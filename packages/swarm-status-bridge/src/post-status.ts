import { createHash } from 'node:crypto';
import {
  createFactoryClient,
  postMessage,
  type FactoryClientOptions,
} from '@factory/droid-sdk/api';
import { z } from 'zod';

/**
 * Thrown when a caller attempts to impersonate an internal Droid session or
 * orchestrator identity (`assemblySessionId` or `sender`) instead of using
 * explicit `external=eve` attribution.
 */
export class ExternalAttributionError extends Error {
  readonly code: 'IMPERSONATION_FORBIDDEN' | 'INVALID_STATUS_PAYLOAD';

  constructor(
    code: ExternalAttributionError['code'],
    message: string,
  ) {
    super(message);
    this.name = 'ExternalAttributionError';
    this.code = code;
  }
}

/**
 * Thrown when the opt-in CAS board helper is called without explicit opt-in
 * (`allowExternalWriters: true`).
 */
export class ExternalWriterOptInError extends Error {
  constructor(message?: string) {
    super(
      message ??
        'Refused board mutation: external CAS writes are opt-in only and require allowExternalWriters: true.',
    );
    this.name = 'ExternalWriterOptInError';
  }
}

/**
 * Thrown by a CAS board adapter when an `expectedVersion` precondition fails.
 */
export class CasConflictError extends Error {
  readonly expectedVersion: number;
  readonly actualVersion?: number;

  constructor(expectedVersion: number, actualVersion?: number) {
    super(
      `CAS version conflict: expected version ${expectedVersion}${actualVersion !== undefined ? `, actual version ${actualVersion}` : ''}.`,
    );
    this.name = 'CasConflictError';
    this.expectedVersion = expectedVersion;
    this.actualVersion = actualVersion;
  }
}

/**
 * Thrown when CAS updates still conflict after exhausting `maxRetries`.
 */
export class CasMaxRetriesError extends Error {
  readonly attempts: number;

  constructor(attempts: number) {
    super(`CAS update failed after ${attempts} conflicting attempt(s).`);
    this.name = 'CasMaxRetriesError';
    this.attempts = attempts;
  }
}

export const eveRunStatusSchema = z.enum(['paused', 'completed', 'failed']);

export type EveRunStatus = z.infer<typeof eveRunStatusSchema>;

export const eveRunPendingApprovalSchema = z.object({
  correlationId: z.string().min(1),
  toolName: z.string().min(1),
  reason: z.string().optional(),
});

export const eveRunStatusUpdateSchema = z
  .object({
    /** Target Factory session ID to receive the outbound status note. */
    sessionId: z.string().min(1),
    /** Durable Vercel `eve` workflow run identifier. */
    runId: z.string().min(1),
    /** Vercel Agent Runs OpenTelemetry trace correlation ID. */
    traceId: z.string().min(1),
    /** Lifecycle state of the `eve` run. */
    status: eveRunStatusSchema,
    /** Concise human-readable status summary. */
    summary: z.string().min(1),
    /** Optional git commit SHA produced or checkpointed by the run. */
    commitSha: z.string().min(7).optional(),
    /** Optional git branch name. */
    branch: z.string().min(1).optional(),
    /** Optional pull request URL. */
    prUrl: z.string().url().optional(),
    /** Optional Slack or Web thread URL where approvals/progress live. */
    threadUrl: z.string().url().optional(),
    /** Optional deep link to Vercel Agent Runs trace UI. */
    traceUrl: z.string().url().optional(),
    /** Present when `status === 'paused'` awaiting human approval. */
    pendingApproval: eveRunPendingApprovalSchema.optional(),
    /** Optional explicit idempotency key for safe retries. */
    idempotencyKey: z
      .string()
      .regex(/^[A-Za-z0-9_-]{1,128}$/)
      .optional(),
    /** Optional Factory organization header for JWT auth. */
    orgId: z.string().min(1).optional(),
  })
  .strict();

export type EveRunStatusUpdate = z.infer<typeof eveRunStatusUpdateSchema>;

export interface FactoryPostMessageRequest {
  readonly sessionId: string;
  readonly text: string;
  readonly idempotencyKey: string;
  readonly orgId?: string;
}

export interface FactoryPostMessageResult {
  readonly messageId: string;
  readonly status: string;
}

/**
 * Injectable outbound-only client surface wrapping `@factory/droid-sdk/api`.
 * Never requires a hosted ingress server.
 */
export interface FactorySessionClient {
  postMessage(
    request: FactoryPostMessageRequest,
  ): Promise<FactoryPostMessageResult>;
}

export interface PostEveRunStatusOptions {
  /** Injectable Factory session client; when omitted, uses `@factory/droid-sdk/api`. */
  readonly client?: FactorySessionClient;
  /** Options forwarded to `createFactoryClient` when `client` is omitted. */
  readonly factoryClientOptions?: FactoryClientOptions;
}

export interface PostEveRunStatusResult {
  readonly messageId: string;
  readonly sessionStatus: string;
  readonly idempotencyKey: string;
  readonly envelope: string;
  readonly attribution: {
    readonly external: 'eve';
    readonly runId: string;
    readonly traceId: string;
    readonly status: EveRunStatus;
  };
}

/**
 * Guards against any attempt to spoof a Droid `assemblySessionId` or internal
 * Factory `sender` identity (`orchestrator` / `agent`) on outbound status posts.
 */
function assertNoDroidImpersonation(rawInput: unknown): void {
  if (!rawInput || typeof rawInput !== 'object') {
    return;
  }
  const record = rawInput as Record<string, unknown>;
  if ('assemblySessionId' in record && record.assemblySessionId !== undefined) {
    throw new ExternalAttributionError(
      'IMPERSONATION_FORBIDDEN',
      'Refused status post: assemblySessionId impersonation is forbidden. External runs must attribute as external=eve.',
    );
  }
  if ('sender' in record && record.sender !== undefined) {
    throw new ExternalAttributionError(
      'IMPERSONATION_FORBIDDEN',
      'Refused status post: setting internal Factory sender identity is forbidden. External runs must attribute as external=eve.',
    );
  }
}

/**
 * Formats an outbound status envelope with explicit external attribution
 * (`external=eve`, `runId=`, `trace=`, `status=`) and structured links.
 */
export function formatEveStatusEnvelope(update: EveRunStatusUpdate): string {
  assertNoDroidImpersonation(update);
  const parsed = eveRunStatusUpdateSchema.parse(update);

  const header = `[external=eve runId=${parsed.runId} trace=${parsed.traceId} status=${parsed.status}]`;
  const lines: string[] = [header, parsed.summary];

  if (parsed.branch || parsed.commitSha) {
    const gitBits = [
      parsed.branch ? `branch=${parsed.branch}` : null,
      parsed.commitSha ? `commit=${parsed.commitSha}` : null,
    ].filter((bit): bit is string => bit !== null);
    lines.push(`git: ${gitBits.join(' ')}`);
  }

  if (parsed.prUrl) {
    lines.push(`pr: ${parsed.prUrl}`);
  }
  if (parsed.traceUrl) {
    lines.push(`traceUrl: ${parsed.traceUrl}`);
  }
  if (parsed.threadUrl) {
    lines.push(`thread: ${parsed.threadUrl}`);
  }
  if (parsed.pendingApproval) {
    const approvalParts = [
      `tool=${parsed.pendingApproval.toolName}`,
      `correlation=${parsed.pendingApproval.correlationId}`,
      parsed.pendingApproval.reason
        ? `reason=${parsed.pendingApproval.reason}`
        : null,
    ].filter((part): part is string => part !== null);
    lines.push(`approval_pending: ${approvalParts.join(' ')}`);
  }

  return lines.join('\n');
}

/**
 * Derives a deterministic `Idempotency-Key` (valid per Factory API constraints:
 * 1-128 chars of `[A-Za-z0-9_-]`) for status delivery retries.
 */
export function computeStatusIdempotencyKey(update: {
  readonly sessionId: string;
  readonly runId: string;
  readonly traceId: string;
  readonly status: EveRunStatus;
  readonly commitSha?: string;
}): string {
  const hash = createHash('sha256')
    .update(
      `${update.sessionId}:${update.runId}:${update.traceId}:${update.status}:${update.commitSha ?? ''}`,
    )
    .digest('hex')
    .slice(0, 32);
  return `vesper_eve_${hash}`;
}

/**
 * Creates a `FactorySessionClient` backed directly by `@factory/droid-sdk/api`
 * (`createFactoryClient` + `postMessage`). Never sets `body.sender`, ensuring
 * external `eve` status messages never impersonate a Droid session or agent.
 */
export function createSdkFactorySessionClient(
  options: FactoryClientOptions = {},
): FactorySessionClient {
  const client = createFactoryClient(options);

  return {
    async postMessage(
      request: FactoryPostMessageRequest,
    ): Promise<FactoryPostMessageResult> {
      const response = await postMessage({
        client,
        path: { sessionId: request.sessionId },
        body: {
          text: request.text,
        },
        headers: {
          'Idempotency-Key': request.idempotencyKey,
          ...(request.orgId ? { 'X-Factory-Org-Id': request.orgId } : {}),
        },
      });

      if (response.error || !response.data) {
        const detail =
          typeof response.error === 'object' && response.error !== null
            ? JSON.stringify(response.error)
            : String(response.error ?? 'Unknown Factory API error');
        throw new Error(`Factory postMessage failed: ${detail}`);
      }

      return {
        messageId: response.data.messageId,
        status: response.data.status,
      };
    },
  };
}

/**
 * Posts a structured status update from a paused, completed, or failed `eve`
 * run into a Factory session with explicit `external=eve` attribution and
 * `trace=` correlation ID propagation. Requires zero hosted ingress server.
 */
export async function postEveRunStatus(
  update: EveRunStatusUpdate,
  options: PostEveRunStatusOptions = {},
): Promise<PostEveRunStatusResult> {
  assertNoDroidImpersonation(update);

  const parsedResult = eveRunStatusUpdateSchema.safeParse(update);
  if (!parsedResult.success) {
    throw new ExternalAttributionError(
      'INVALID_STATUS_PAYLOAD',
      `Invalid eve status update payload: ${parsedResult.error.issues
        .map((issue) => `${issue.path.join('.')}: ${issue.message}`)
        .join('; ')}`,
    );
  }
  const parsed = parsedResult.data;

  const envelope = formatEveStatusEnvelope(parsed);
  const idempotencyKey =
    parsed.idempotencyKey ?? computeStatusIdempotencyKey(parsed);
  const client =
    options.client ?? createSdkFactorySessionClient(options.factoryClientOptions);

  const delivered = await client.postMessage({
    sessionId: parsed.sessionId,
    text: envelope,
    idempotencyKey,
    orgId: parsed.orgId,
  });

  return {
    messageId: delivered.messageId,
    sessionStatus: delivered.status,
    idempotencyKey,
    envelope,
    attribution: {
      external: 'eve',
      runId: parsed.runId,
      traceId: parsed.traceId,
      status: parsed.status,
    },
  };
}

export interface CasBoardSnapshot<TState> {
  readonly version: number;
  readonly state: TState;
}

export interface CasBoardWriteResult<TState> {
  readonly ok: boolean;
  readonly conflict?: boolean;
  readonly version: number;
  readonly state: TState;
}

export interface CasBoardAdapter<TState> {
  read(): Promise<CasBoardSnapshot<TState>>;
  write(params: {
    readonly expectedVersion: number;
    readonly nextState: TState;
    readonly attribution: {
      readonly external: 'eve';
      readonly runId: string;
      readonly traceId: string;
    };
  }): Promise<CasBoardWriteResult<TState>>;
}

export interface UpdateExternalBoardWithCasOptions<TState> {
  /**
   * Opt-in safety flag: MUST be explicitly set to `true` only when the target
   * board explicitly allows external writers.
   */
  readonly allowExternalWriters: boolean;
  readonly adapter: CasBoardAdapter<TState>;
  readonly runId: string;
  readonly traceId: string;
  readonly updater: (current: TState) => TState;
  /** Maximum number of CAS attempts before failing (defaults to 5). */
  readonly maxRetries?: number;
  /** Optional delay hook between conflict retries. */
  readonly onRetryDelay?: (attempt: number) => Promise<void>;
}

/**
 * Opt-in compare-and-swap (CAS) board update helper with `expectedVersion`
 * conflict retries. Only permitted when the board explicitly enables external
 * writers (`allowExternalWriters: true`). Always tags writes with
 * `{ external: 'eve', runId, traceId }`.
 */
export async function updateExternalBoardWithCas<TState>(
  options: UpdateExternalBoardWithCasOptions<TState>,
): Promise<{
  readonly version: number;
  readonly state: TState;
  readonly attempts: number;
}> {
  if (options.allowExternalWriters !== true) {
    throw new ExternalWriterOptInError();
  }

  const maxRetries = Math.max(1, options.maxRetries ?? 5);

  for (let attempt = 1; attempt <= maxRetries; attempt += 1) {
    const snapshot = await options.adapter.read();
    const nextState = options.updater(snapshot.state);

    try {
      const writeResult = await options.adapter.write({
        expectedVersion: snapshot.version,
        nextState,
        attribution: {
          external: 'eve',
          runId: options.runId,
          traceId: options.traceId,
        },
      });

      if (writeResult.ok && !writeResult.conflict) {
        return {
          version: writeResult.version,
          state: writeResult.state,
          attempts: attempt,
        };
      }
    } catch (error) {
      if (!(error instanceof CasConflictError)) {
        throw error;
      }
    }

    if (attempt < maxRetries && options.onRetryDelay) {
      await options.onRetryDelay(attempt);
    }
  }

  throw new CasMaxRetriesError(maxRetries);
}
