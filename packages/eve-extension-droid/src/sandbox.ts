import { createHmac, timingSafeEqual } from 'node:crypto';
import {
  VercelSandbox,
  type VercelSandboxEnvironmentOptions,
  type VercelSandboxSession,
} from 'eve/sandbox/vercel';
import {
  buildDroidBootstrapRecipe,
  DEFAULT_DROID_DOWNLOAD_BASE_URL,
  DEFAULT_DROID_NETWORK_ALLOWLIST,
  DEFAULT_DROID_SHA256,
  DEFAULT_DROID_VERSION,
  DroidBootstrapSecurityError,
  validateNoBakedSecrets,
  type DroidSandboxRunner,
} from '@vesper/harness-droid';
import { z } from 'zod';
import {
  type DroidCheckpointStore,
  type DroidWorkflowCheckpoint,
} from '../extension/lib/checkpoint-store.js';

const SHA256_HEX_RE = /^[a-fA-F0-9]{64}$/;

const FORBIDDEN_SNAPSHOT_ENV_KEY_RE =
  /(?:^|_)(?:API_KEY|SECRET|TOKEN|PASSWORD|PRIVATE_KEY|ACCESS_KEY|CREDENTIAL)(?:$|_)/i;

const FORBIDDEN_SNAPSHOT_ENV_VALUE_RE =
  /(?:\bfk-[A-Za-z0-9_-]{12,}\b|\bBearer\s+[A-Za-z0-9._-]{16,}\b|\bsk-[A-Za-z0-9_-]{16,}\b)/;

type DistributiveOmit<T, K extends PropertyKey> = T extends unknown
  ? Omit<T, K>
  : never;

export interface CreateDroidSandboxEnvironmentOptions {
  /** Pinned Factory Droid CLI version (e.g. `1.28.0`). */
  readonly droidVersion?: string;
  /** Expected 64-char SHA-256 hex digest for the pinned Droid binary. */
  readonly droidSha256?: string;
  /** Optional download base URL for pinned Droid binaries. */
  readonly downloadBaseUrl?: string;
  /** Explicit outbound hostname allowlist. Wildcards are rejected. */
  readonly networkPolicyAllow?: ReadonlyArray<string>;
  /** Denied CIDR subnets (defaults to blocking cloud metadata `169.254.169.254/32`). */
  readonly deniedSubnets?: ReadonlyArray<string>;
  /** Optional extra non-secret bootstrap files to stage during `prepare`. */
  readonly extraBootstrapFiles?: ReadonlyArray<{
    readonly path: string;
    readonly content: string;
  }>;
  /** Optional additional non-secret environment variables for snapshot preparation. */
  readonly env?: Record<string, string>;
  /** Optional Vercel sandbox options forwarded to `VercelSandbox.environment(...)`. */
  readonly vercel?: DistributiveOmit<
    VercelSandboxEnvironmentOptions,
    'prepare' | 'networkPolicy' | 'env'
  >;
  /** Optional user hook executed after Droid installation and SHA-256 verification. */
  readonly prepare?: (sandbox: VercelSandboxSession) => void | Promise<void>;
}

/**
 * Validates that snapshot-level environment variables contain no credentials or
 * tokens so secrets are never baked into reusable Vercel Sandbox snapshots.
 */
export function assertNoSnapshotSecrets(
  env?: Readonly<Record<string, string>>,
): void {
  if (!env) {
    return;
  }
  for (const [key, value] of Object.entries(env)) {
    if (FORBIDDEN_SNAPSHOT_ENV_KEY_RE.test(key)) {
      throw new DroidBootstrapSecurityError(
        'BAKED_SECRET_DETECTED',
        `Refusing sandbox snapshot env var "${key}": secrets must be injected at runtime, never baked into snapshots.`,
      );
    }
    if (FORBIDDEN_SNAPSHOT_ENV_VALUE_RE.test(value)) {
      throw new DroidBootstrapSecurityError(
        'BAKED_SECRET_DETECTED',
        `Refusing sandbox snapshot env var "${key}": value appears to contain a credential or bearer token.`,
      );
    }
  }
}

/**
 * Prepares a `VercelSandboxSession` during `VercelSandbox.environment({ prepare })`
 * by writing the secret-free pinned bootstrap script, installing Factory Droid
 * with auto-updates disabled, and verifying its SHA-256 digest before execution.
 */
export async function prepareDroidVercelSandboxSession(
  sandbox: Pick<VercelSandboxSession, 'run' | 'writeTextFile'>,
  options: Pick<
    CreateDroidSandboxEnvironmentOptions,
    'droidVersion' | 'droidSha256' | 'downloadBaseUrl' | 'extraBootstrapFiles'
  > = {},
): Promise<{
  readonly droidVersion: string;
  readonly droidSha256: string;
  readonly verifiedSha256: string;
}> {
  const droidVersion = options.droidVersion ?? DEFAULT_DROID_VERSION;
  const expectedSha256 = (options.droidSha256 ?? DEFAULT_DROID_SHA256)
    .trim()
    .toLowerCase();

  const bootstrap = buildDroidBootstrapRecipe({
    droidVersion,
    droidSha256: expectedSha256,
    downloadBaseUrl: options.downloadBaseUrl ?? DEFAULT_DROID_DOWNLOAD_BASE_URL,
    extraFiles: options.extraBootstrapFiles,
  });

  // Double-check no secrets leaked via extraBootstrapFiles.
  validateNoBakedSecrets(bootstrap);

  for (const file of bootstrap.files) {
    await sandbox.writeTextFile({
      path: file.path,
      content: file.content,
    });
  }

  for (const cmd of bootstrap.commands) {
    const result = await sandbox.run({
      command: cmd.command,
      workingDirectory: bootstrap.bootstrapDir,
      env: { FACTORY_DROID_AUTO_UPDATE_ENABLED: 'false' },
    });
    if (result.exitCode !== 0) {
      const detail = result.stderr || result.stdout || `exit code ${result.exitCode}`;
      if (/sha-?256|checksum/i.test(detail)) {
        throw new DroidBootstrapSecurityError(
          'CHECKSUM_MISMATCH',
          `Droid binary SHA-256 verification failed during sandbox prepare: ${detail.trim()}`,
        );
      }
      throw new DroidBootstrapSecurityError(
        'BOOTSTRAP_COMMAND_FAILED',
        `Droid sandbox prepare command failed: ${detail.trim()}`,
      );
    }
  }

  const verifyResult = await sandbox.run({
    command: 'sha256sum "${HOME:-/root}/.local/bin/droid"',
    env: { FACTORY_DROID_AUTO_UPDATE_ENABLED: 'false' },
  });

  if (verifyResult.exitCode !== 0) {
    throw new DroidBootstrapSecurityError(
      'CHECKSUM_MISMATCH',
      `Failed to verify installed droid binary SHA-256: ${verifyResult.stderr || verifyResult.stdout}`,
    );
  }

  const actualSha256 =
    verifyResult.stdout.trim().split(/\s+/)[0]?.toLowerCase() ?? '';
  if (!SHA256_HEX_RE.test(actualSha256) || actualSha256 !== expectedSha256) {
    throw new DroidBootstrapSecurityError(
      'CHECKSUM_MISMATCH',
      `Installed droid binary checksum mismatch: expected ${expectedSha256}, got ${actualSha256 || '(empty)'}`,
    );
  }

  return {
    droidVersion,
    droidSha256: expectedSha256,
    verifiedSha256: actualSha256,
  };
}

/**
 * Helper for mounting eve agents to call inside `agent/sandbox.ts`:
 * ```ts
 * import { createDroidSandboxEnvironment } from "@vesper/eve-extension-droid/sandbox";
 *
 * export default createDroidSandboxEnvironment({
 *   droidVersion: "1.28.0",
 *   droidSha256: "...",
 * });
 * ```
 *
 * Per eve 1.0, extensions cannot declare a root sandbox themselves, so the
 * extension exports this helper wrapping `VercelSandbox.environment({ prepare })`.
 * Uses `@vesper/harness-droid`'s pinned binary + SHA-256 bootstrap and never
 * bakes credentials into snapshots.
 */
export type DroidSandboxEnvironment = ReturnType<
  typeof VercelSandbox.environment
>;

export function createDroidSandboxEnvironment(
  options: CreateDroidSandboxEnvironmentOptions = {},
): DroidSandboxEnvironment {
  const droidVersion = options.droidVersion ?? DEFAULT_DROID_VERSION;
  const droidSha256 = (options.droidSha256 ?? DEFAULT_DROID_SHA256)
    .trim()
    .toLowerCase();

  // Fail fast at environment construction time if pin, checksum, or extra files are unsafe.
  const bootstrap = buildDroidBootstrapRecipe({
    droidVersion,
    droidSha256,
    downloadBaseUrl: options.downloadBaseUrl ?? DEFAULT_DROID_DOWNLOAD_BASE_URL,
    extraFiles: options.extraBootstrapFiles,
  });
  validateNoBakedSecrets(bootstrap);
  assertNoSnapshotSecrets(options.env);

  const allowHosts = options.networkPolicyAllow ?? DEFAULT_DROID_NETWORK_ALLOWLIST;
  for (const host of allowHosts) {
    const trimmed = host.trim();
    if (trimmed === '*' || trimmed.includes('*') || trimmed.length === 0) {
      throw new DroidBootstrapSecurityError(
        'INVALID_NETWORK_POLICY',
        `Wildcard or empty host "${host}" is forbidden in networkPolicyAllow.`,
      );
    }
  }

  const snapshotEnv: Record<string, string> = {
    ...(options.env ?? {}),
    FACTORY_DROID_AUTO_UPDATE_ENABLED: 'false',
    VESPER_DROID_VERSION: droidVersion,
  };
  assertNoSnapshotSecrets(snapshotEnv);

  const baseOptions = {
    env: snapshotEnv,
    networkPolicy:
      allowHosts.length > 0
        ? {
            allow: [...new Set(allowHosts)],
            subnets: {
              deny: [...(options.deniedSubnets ?? ['169.254.169.254/32'])],
            },
          }
        : ('deny-all' as const),
    async prepare(sandbox: VercelSandboxSession) {
      await prepareDroidVercelSandboxSession(sandbox, {
        droidVersion,
        droidSha256,
        downloadBaseUrl: options.downloadBaseUrl,
        extraBootstrapFiles: options.extraBootstrapFiles,
      });
      if (options.prepare) {
        await options.prepare(sandbox);
      }
    },
  };

  const envOptions: VercelSandboxEnvironmentOptions = options.vercel
    ? ({ ...options.vercel, ...baseOptions } as VercelSandboxEnvironmentOptions)
    : baseOptions;

  return VercelSandbox.environment(envOptions);
}

/**
 * Verifies Vercel's `x-vercel-signature` HMAC header using constant-time
 * comparison. Supports standard Vercel HMAC-SHA1 hex signatures as well as
 * `sha256=<hex>` / 64-char hex HMAC-SHA256 signatures.
 */
export function verifyVercelWebhookSignature(
  rawBody: string | Uint8Array,
  signatureHeader: string | null | undefined,
  secret: string,
): { readonly valid: boolean; readonly algorithm?: 'sha1' | 'sha256' } {
  if (!secret || !signatureHeader) {
    return { valid: false };
  }

  const trimmed = signatureHeader.trim();
  if (trimmed.length === 0) {
    return { valid: false };
  }

  let algorithm: 'sha1' | 'sha256';
  let providedHex: string;

  if (trimmed.toLowerCase().startsWith('sha256=')) {
    algorithm = 'sha256';
    providedHex = trimmed.slice('sha256='.length).trim().toLowerCase();
  } else if (trimmed.toLowerCase().startsWith('sha1=')) {
    algorithm = 'sha1';
    providedHex = trimmed.slice('sha1='.length).trim().toLowerCase();
  } else if (/^[a-fA-F0-9]{64}$/.test(trimmed)) {
    algorithm = 'sha256';
    providedHex = trimmed.toLowerCase();
  } else if (/^[a-fA-F0-9]{40}$/.test(trimmed)) {
    algorithm = 'sha1';
    providedHex = trimmed.toLowerCase();
  } else {
    return { valid: false };
  }

  const expectedHex = createHmac(algorithm, secret)
    .update(rawBody)
    .digest('hex')
    .toLowerCase();

  const providedBuf = Buffer.from(providedHex, 'hex');
  const expectedBuf = Buffer.from(expectedHex, 'hex');
  if (providedBuf.length !== expectedBuf.length) {
    return { valid: false };
  }

  return timingSafeEqual(providedBuf, expectedBuf)
    ? { valid: true, algorithm }
    : { valid: false };
}

export const sandboxExpiringWebhookPayloadSchema = z.object({
  id: z.string().min(1).optional(),
  type: z.literal('sandbox.session.expiring'),
  createdAt: z.union([z.number(), z.string()]).optional(),
  payload: z.object({
    sandboxId: z.string().min(1),
    sessionId: z.string().min(1).optional(),
    stepKey: z.string().min(1).optional(),
    runId: z.string().min(1).optional(),
    traceId: z.string().min(1).optional(),
    expiresAt: z.string().optional(),
    remainingMs: z.number().nonnegative().optional(),
    projectId: z.string().optional(),
  }),
});

export type SandboxExpiringWebhookEvent = z.infer<
  typeof sandboxExpiringWebhookPayloadSchema
>;

export interface GitCheckpointSnapshot {
  readonly commitSha: string | null;
  readonly diff?: string | null;
  readonly branch?: string | null;
}

export interface HandleSandboxExpiringWebhookOptions {
  /** Shared webhook signing secret used to verify `x-vercel-signature`. */
  readonly webhookSecret: string;
  /** Durable checkpoint store receiving flushed `sessionId` and git state. */
  readonly checkpointStore: DroidCheckpointStore;
  /** Optional custom git state collector (overrides `sandboxRunner` when provided). */
  readonly captureGitState?: (
    event: SandboxExpiringWebhookEvent,
  ) => Promise<GitCheckpointSnapshot>;
  /** Optional sandbox runner used to capture `git rev-parse HEAD`, branch, and diff. */
  readonly sandboxRunner?: DroidSandboxRunner;
  /** Optional callback to request a Vercel Sandbox lease extension. */
  readonly requestExtension?: (
    event: SandboxExpiringWebhookEvent,
  ) => Promise<{ readonly extended: boolean; readonly newExpiresAt?: string }>;
  /** Optional clock for deterministic timestamps. */
  readonly now?: () => string;
}

export interface SandboxExpiringWebhookResult {
  readonly ok: boolean;
  readonly httpStatus: 200 | 400 | 401;
  readonly action: 'hibernated' | 'extended' | 'rejected';
  readonly signatureAlgorithm?: 'sha1' | 'sha256';
  readonly sandboxId?: string;
  readonly sessionId?: string;
  readonly stepKey?: string;
  readonly commitSha?: string | null;
  readonly diffCaptured?: boolean;
  readonly branch?: string | null;
  readonly extended?: boolean;
  readonly newExpiresAt?: string;
  readonly checkpoint?: DroidWorkflowCheckpoint;
  readonly checkpointedAt?: string;
  readonly error?: string;
}

export interface WebhookRequestLike {
  readonly headers: { get(name: string): string | null };
  text(): Promise<string>;
}

/**
 * Handles Vercel's `sandbox.session.expiring` lifecycle webhook:
 * 1. Verifies `x-vercel-signature` HMAC-SHA1/SHA256 cleanly.
 * 2. Checkpoints current git state (`commitSha`, `diff`, `branch`).
 * 3. Flushes the Droid `sessionId` and git state into durable checkpoint storage.
 * 4. Returns structured hibernation/extension metadata.
 */
export async function handleSandboxExpiringWebhook(
  request: Request | WebhookRequestLike,
  options: HandleSandboxExpiringWebhookOptions,
): Promise<SandboxExpiringWebhookResult> {
  const rawBody = await request.text();
  const signatureHeader = request.headers.get('x-vercel-signature');
  const sig = verifyVercelWebhookSignature(
    rawBody,
    signatureHeader,
    options.webhookSecret,
  );

  if (!sig.valid) {
    return {
      ok: false,
      httpStatus: 401,
      action: 'rejected',
      error: 'Invalid or missing x-vercel-signature header.',
    };
  }

  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(rawBody);
  } catch {
    return {
      ok: false,
      httpStatus: 400,
      action: 'rejected',
      error: 'Malformed JSON webhook body.',
    };
  }

  const parsed = sandboxExpiringWebhookPayloadSchema.safeParse(parsedJson);
  if (!parsed.success) {
    return {
      ok: false,
      httpStatus: 400,
      action: 'rejected',
      error: `Invalid sandbox.session.expiring payload: ${parsed.error.issues
        .map((issue) => `${issue.path.join('.')}: ${issue.message}`)
        .join('; ')}`,
    };
  }

  const event = parsed.data;
  const { sandboxId } = event.payload;
  const timestamp = options.now?.() ?? new Date().toISOString();

  // Locate existing checkpoint by explicit stepKey, sandboxId, or sessionId.
  let existing: DroidWorkflowCheckpoint | undefined;
  if (event.payload.stepKey) {
    existing = await options.checkpointStore.get(event.payload.stepKey);
  }
  if (!existing) {
    existing = await options.checkpointStore.findBySandboxId(sandboxId);
  }
  if (!existing && event.payload.sessionId) {
    existing = await options.checkpointStore.findBySessionId(
      event.payload.sessionId,
    );
  }

  const gitSnapshot = options.captureGitState
    ? await options.captureGitState(event)
    : await captureGitStateFromRunner(options.sandboxRunner);

  const extensionResult = options.requestExtension
    ? await options.requestExtension(event)
    : { extended: false as const };

  const stepKey = existing?.stepKey ?? event.payload.stepKey ?? `sandbox:${sandboxId}`;
  const sessionId = event.payload.sessionId ?? existing?.sessionId ?? `session:${sandboxId}`;
  const runId = event.payload.runId ?? existing?.runId ?? `run:${sandboxId}`;
  const commitSha = gitSnapshot.commitSha ?? existing?.commitSha ?? null;
  const diff = gitSnapshot.diff ?? existing?.diff ?? null;
  const branch = gitSnapshot.branch ?? existing?.branch ?? null;
  const traceId = event.payload.traceId ?? existing?.traceId ?? null;

  const updatedCheckpoint = await options.checkpointStore.update(stepKey, (current) => ({
    stepKey,
    runId: current?.runId ?? runId,
    sessionId: current?.sessionId ?? sessionId,
    sandboxId,
    commitSha,
    diff,
    branch,
    prUrl: current?.prUrl ?? null,
    pendingApproval: current?.pendingApproval ?? null,
    status: extensionResult.extended
      ? current?.status ?? 'running'
      : 'hibernated',
    traceId: current?.traceId ?? traceId,
    usage: current?.usage ?? null,
    sideEffectKeys: current?.sideEffectKeys,
    summary: current?.summary ?? null,
    error: current?.error ?? null,
    updatedAt: timestamp,
  }));

  return {
    ok: true,
    httpStatus: 200,
    action: extensionResult.extended ? 'extended' : 'hibernated',
    signatureAlgorithm: sig.algorithm,
    sandboxId,
    sessionId: updatedCheckpoint.sessionId,
    stepKey: updatedCheckpoint.stepKey,
    commitSha: updatedCheckpoint.commitSha,
    diffCaptured: Boolean(diff && diff.length > 0),
    branch: updatedCheckpoint.branch,
    extended: extensionResult.extended,
    ...(extensionResult.newExpiresAt
      ? { newExpiresAt: extensionResult.newExpiresAt }
      : {}),
    checkpoint: updatedCheckpoint,
    checkpointedAt: timestamp,
  };
}

async function captureGitStateFromRunner(
  runner?: DroidSandboxRunner,
): Promise<GitCheckpointSnapshot> {
  if (!runner) {
    return { commitSha: null, diff: null, branch: null };
  }

  let commitSha: string | null = null;
  let diff: string | null = null;
  let branch: string | null = null;

  try {
    const shaRes = await runner.run({ command: 'git rev-parse HEAD' });
    if (shaRes.exitCode === 0 && shaRes.stdout.trim().length > 0) {
      commitSha = shaRes.stdout.trim();
    }
  } catch {
    // Non-git workspace or runner unavailable.
  }

  try {
    const branchRes = await runner.run({
      command: 'git rev-parse --abbrev-ref HEAD',
    });
    if (branchRes.exitCode === 0 && branchRes.stdout.trim().length > 0) {
      branch = branchRes.stdout.trim();
    }
  } catch {
    // Best-effort branch capture.
  }

  try {
    const diffRes = await runner.run({ command: 'git diff HEAD' });
    if (diffRes.exitCode === 0) {
      diff = diffRes.stdout;
    }
  } catch {
    // Best-effort diff capture.
  }

  return { commitSha, diff, branch };
}
