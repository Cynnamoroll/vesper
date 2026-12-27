import { createHash } from 'node:crypto';
import {
  HarnessError,
  type HarnessV2GateBuiltinToolFunction,
  type HarnessV2Store,
} from '@ai-sdk/harness';
import type { JSONObject, JSONValue } from '@ai-sdk/provider';
import {
  ToolConfirmationOutcome,
  type ClientPermissionHandler,
  type RequestPermissionHandlerResult,
  type RequestPermissionRequestParams,
} from '@factory/droid-sdk/node';
import {
  compareAutonomyLevels,
  DROID_AUTONOMY_LEVELS,
  type DroidAutonomyLevel,
  type DroidCreateSessionRequest,
} from './types.js';

export { compareAutonomyLevels };

const APPROVAL_STORE_PREFIX = 'droid:approval:';

/**
 * Thrown when a requested autonomy level or confirmation outcome attempts to
 * elevate Droid privileges above the configured `maxAutonomyCeiling`, or when
 * Factory project rules would be stripped.
 */
export class AutonomyCeilingError extends HarnessError {
  readonly requested: DroidAutonomyLevel;
  readonly ceiling: DroidAutonomyLevel;

  constructor(
    requested: DroidAutonomyLevel,
    ceiling: DroidAutonomyLevel,
    message?: string,
  ) {
    super({
      message:
        message ??
        `Refused autonomy elevation: requested "${requested}" exceeds repository ceiling "${ceiling}".`,
    });
    this.requested = requested;
    this.ceiling = ceiling;
  }
}

/**
 * Thrown when a tool call suspends for human approval and no in-band decision
 * is available yet. Carries the idempotent correlation ID for resume.
 */
export class ApprovalPauseError extends HarnessError {
  readonly correlationId: string;
  readonly toolCallId: string;
  readonly toolName: string;

  constructor(params: {
    readonly correlationId: string;
    readonly toolCallId: string;
    readonly toolName: string;
  }) {
    super({
      message: `Tool "${params.toolName}" (${params.toolCallId}) paused awaiting approval (${params.correlationId}).`,
    });
    this.correlationId = params.correlationId;
    this.toolCallId = params.toolCallId;
    this.toolName = params.toolName;
  }
}

export type PendingDroidApproval = {
  readonly correlationId: string;
  readonly sessionId: string;
  readonly toolCallId: string;
  readonly toolName: string;
  readonly confirmationType: string;
  readonly input: JSONValue;
  readonly status: 'pending' | 'approved' | 'denied';
  readonly outcome: string | null;
  readonly reason: string | null;
};

export interface DroidApprovalDecision {
  readonly approved: boolean;
  readonly outcome?: ToolConfirmationOutcome;
  readonly reason?: string;
}

export interface DroidApprovalBridgeOptions {
  readonly maxAutonomyCeiling: DroidAutonomyLevel;
  readonly store?: HarnessV2Store;
  /**
   * When `'suspend'`, unresolved approval requests persist state and throw
   * `ApprovalPauseError` so a durable workflow can pause and resume after restart.
   * When `'await'`, the handler awaits `resolveApproval(correlationId, decision)`.
   */
  readonly mode?: 'suspend' | 'await';
  readonly onApprovalRequested?: (pending: PendingDroidApproval) => void;
  readonly onApprovalResolved?: (pending: PendingDroidApproval) => void;
}

/**
 * Enforces that a requested autonomy level never silently elevates above
 * the configured repository ceiling.
 */
export function enforceAutonomyCeiling(
  requested: DroidAutonomyLevel,
  ceiling: DroidAutonomyLevel,
): DroidAutonomyLevel {
  if (!DROID_AUTONOMY_LEVELS.includes(requested) || !DROID_AUTONOMY_LEVELS.includes(ceiling)) {
    throw new AutonomyCeilingError(requested, ceiling);
  }
  if (compareAutonomyLevels(requested, ceiling) > 0) {
    throw new AutonomyCeilingError(requested, ceiling);
  }
  return requested;
}

/**
 * Determines the minimum autonomy level implied by a `ToolConfirmationOutcome`
 * that alters session autonomy, or `undefined` if the outcome does not elevate
 * autonomy.
 */
export function requiredAutonomyForOutcome(
  outcome: ToolConfirmationOutcome,
): DroidAutonomyLevel | undefined {
  switch (outcome) {
    case ToolConfirmationOutcome.ProceedAutoRunLow:
    case ToolConfirmationOutcome.ProceedNewSessionLow:
      return 'low';
    case ToolConfirmationOutcome.ProceedAutoRunMedium:
    case ToolConfirmationOutcome.ProceedNewSessionMedium:
      return 'medium';
    case ToolConfirmationOutcome.ProceedAutoRun:
    case ToolConfirmationOutcome.ProceedAutoRunHigh:
    case ToolConfirmationOutcome.ProceedNewSession:
    case ToolConfirmationOutcome.ProceedNewSessionHigh:
      return 'high';
    case ToolConfirmationOutcome.ProceedAlways:
    case ToolConfirmationOutcome.ProceedAlwaysForExactPath:
    case ToolConfirmationOutcome.ProceedAlwaysTools:
    case ToolConfirmationOutcome.ProceedAlwaysServer:
      return 'low';
    default:
      return undefined;
  }
}

/**
 * Validates that a `ToolConfirmationOutcome` does not elevate session autonomy
 * beyond `maxAutonomyCeiling`.
 */
export function assertOutcomeWithinCeiling(
  outcome: ToolConfirmationOutcome,
  ceiling: DroidAutonomyLevel,
): ToolConfirmationOutcome {
  const implied = requiredAutonomyForOutcome(outcome);
  if (implied && compareAutonomyLevels(implied, ceiling) > 0) {
    throw new AutonomyCeilingError(
      implied,
      ceiling,
      `Refused ToolConfirmationOutcome "${outcome}": implies autonomy "${implied}" above ceiling "${ceiling}".`,
    );
  }
  return outcome;
}

/**
 * Verifies that Factory project rules (`AGENTS.md`, `.factory/skills`, custom droids)
 * are preserved on session creation.
 */
export function assertFactoryProjectRulesPreserved(
  request: DroidCreateSessionRequest,
  preserveFactoryProjectRules: boolean,
): void {
  if (!preserveFactoryProjectRules) {
    return;
  }
  if (request.disableBuiltinSkills === true) {
    throw new HarnessError({
      message:
        'Factory safety invariant violated: disableBuiltinSkills cannot be enabled when preserveFactoryProjectRules is true.',
    });
  }
  if (typeof request.systemPrompt === 'string') {
    throw new HarnessError({
      message:
        'Factory safety invariant violated: raw systemPrompt replacement would override AGENTS.md and Factory presets. Use { type: "preset", preset: "droid", append } instead.',
    });
  }
}

/**
 * Computes a deterministic, idempotent correlation ID for a Droid permission
 * prompt so pauses survive process restarts and replays.
 */
export function computeApprovalCorrelationId(params: {
  readonly sessionId: string;
  readonly toolCallId: string;
  readonly toolName: string;
}): string {
  const digest = createHash('sha256')
    .update(`${params.sessionId}:${params.toolCallId}:${params.toolName}`)
    .digest('hex')
    .slice(0, 24);
  return `appr_${digest}`;
}

/**
 * Bridges Factory Droid's `ToolConfirmationOutcome` permission callbacks with
 * `HarnessV2` / `eve` approval pauses and enforces autonomy ceiling invariants.
 */
export class DroidApprovalBridge {
  readonly maxAutonomyCeiling: DroidAutonomyLevel;
  private readonly mode: 'suspend' | 'await';
  private readonly store?: HarnessV2Store;
  private readonly onApprovalRequested?: (pending: PendingDroidApproval) => void;
  private readonly onApprovalResolved?: (pending: PendingDroidApproval) => void;

  private readonly records = new Map<string, PendingDroidApproval>();
  private readonly waiters = new Map<
    string,
    Array<{
      readonly resolve: (result: RequestPermissionHandlerResult) => void;
      readonly reject: (error: unknown) => void;
    }>
  >();

  constructor(options: DroidApprovalBridgeOptions) {
    this.maxAutonomyCeiling = options.maxAutonomyCeiling;
    this.mode = options.mode ?? 'await';
    this.store = options.store;
    this.onApprovalRequested = options.onApprovalRequested;
    this.onApprovalResolved = options.onApprovalResolved;
    this.hydrateFromStore();
  }

  /**
   * Returns a snapshot of all tracked approvals so callers can persist them
   * across process restarts.
   */
  exportState(): ReadonlyArray<PendingDroidApproval> {
    return [...this.records.values()];
  }

  /**
   * Restores previously exported approval records (idempotent).
   */
  restoreState(records: ReadonlyArray<PendingDroidApproval>): void {
    for (const record of records) {
      this.records.set(record.correlationId, record);
    }
  }

  /**
   * Looks up a tracked approval record by its correlation ID.
   */
  getApproval(correlationId: string): PendingDroidApproval | undefined {
    return this.records.get(correlationId);
  }

  /**
   * Lists all approvals still awaiting a human decision.
   */
  getPendingApprovals(): ReadonlyArray<PendingDroidApproval> {
    return [...this.records.values()].filter((r) => r.status === 'pending');
  }

  /**
   * Records the human's decision for a pending (or previously recorded) approval
   * request. Idempotent for repeated identical decisions; enforces autonomy ceiling.
   */
  async resolveApproval(
    correlationId: string,
    decision: DroidApprovalDecision,
  ): Promise<PendingDroidApproval> {
    const existing = this.records.get(correlationId);
    if (!existing) {
      throw new HarnessError({
        message: `Unknown approval correlationId "${correlationId}".`,
      });
    }

    const desiredOutcome = decision.approved
      ? assertOutcomeWithinCeiling(
          decision.outcome ?? ToolConfirmationOutcome.ProceedOnce,
          this.maxAutonomyCeiling,
        )
      : ToolConfirmationOutcome.Cancel;

    const desiredStatus: PendingDroidApproval['status'] = decision.approved
      ? 'approved'
      : 'denied';

    // Idempotent check if already resolved.
    if (existing.status !== 'pending') {
      if (existing.status === desiredStatus && existing.outcome === desiredOutcome) {
        return existing;
      }
      throw new HarnessError({
        message: `Conflicting decision for already-resolved approval "${correlationId}".`,
      });
    }

    const updated: PendingDroidApproval = {
      ...existing,
      status: desiredStatus,
      outcome: desiredOutcome,
      reason: decision.reason ?? null,
    };

    this.records.set(correlationId, updated);
    if (this.store) {
      await this.store.set({
        key: `${APPROVAL_STORE_PREFIX}${correlationId}`,
        value: updated,
      });
    }

    this.onApprovalResolved?.(updated);

    const handlerResult = toPermissionHandlerResult(desiredOutcome, decision.reason);
    const pendingWaiters = this.waiters.get(correlationId);
    if (pendingWaiters) {
      this.waiters.delete(correlationId);
      for (const waiter of pendingWaiters) {
        waiter.resolve(handlerResult);
      }
    }

    return updated;
  }

  /**
   * Creates a `@factory/droid-sdk` `ClientPermissionHandler` wired into this
   * bridge and optionally into `HarnessV2DriveContext.gateBuiltinTool`.
   */
  createPermissionHandler(options?: {
    readonly gateBuiltinTool?: HarnessV2GateBuiltinToolFunction;
    readonly onOutcome?: (toolCallId: string, outcome: ToolConfirmationOutcome) => void;
    readonly abortSignal?: AbortSignal;
  }): ClientPermissionHandler {
    return async (
      params: RequestPermissionRequestParams & { sessionId: string },
    ): Promise<RequestPermissionHandlerResult> => {
      const primary = params.toolUses[0];
      const toolCallId = primary?.toolUse.id ?? 'unknown-tool-call';
      const toolName = primary?.toolUse.name ?? 'unknown-tool';
      const confirmationType = primary?.confirmationType ?? 'exec';
      const inputJson = toJsonValue(primary?.toolUse.input ?? {});

      const correlationId = computeApprovalCorrelationId({
        sessionId: params.sessionId,
        toolCallId,
        toolName,
      });

      // 1. Idempotent replay: if a decision was already recorded prior to restart, return it.
      const existing = this.records.get(correlationId);
      if (existing && existing.status !== 'pending' && existing.outcome) {
        const outcome = assertOutcomeWithinCeiling(
          existing.outcome as ToolConfirmationOutcome,
          this.maxAutonomyCeiling,
        );
        options?.onOutcome?.(toolCallId, outcome);
        return toPermissionHandlerResult(outcome, existing.reason ?? undefined);
      }

      // 2. If HarnessV2's built-in tool gate is available, consult it first.
      if (options?.gateBuiltinTool) {
        const gate = await options.gateBuiltinTool({
          toolCallId,
          toolName,
          input: inputJson,
        });

        if (gate.type === 'approved') {
          const outcome = ToolConfirmationOutcome.ProceedOnce;
          const approvedRecord: PendingDroidApproval = {
            correlationId,
            sessionId: params.sessionId,
            toolCallId,
            toolName,
            confirmationType,
            input: inputJson,
            status: 'approved',
            outcome,
            reason: null,
          };
          this.records.set(correlationId, approvedRecord);
          if (this.store) {
            await this.store.set({
              key: `${APPROVAL_STORE_PREFIX}${correlationId}`,
              value: approvedRecord,
            });
          }
          options.onOutcome?.(toolCallId, outcome);
          return toPermissionHandlerResult(outcome);
        }

        if (gate.type === 'denied') {
          const outcome = ToolConfirmationOutcome.Cancel;
          const deniedRecord: PendingDroidApproval = {
            correlationId,
            sessionId: params.sessionId,
            toolCallId,
            toolName,
            confirmationType,
            input: inputJson,
            status: 'denied',
            outcome,
            reason: gate.reason,
          };
          this.records.set(correlationId, deniedRecord);
          if (this.store) {
            await this.store.set({
              key: `${APPROVAL_STORE_PREFIX}${correlationId}`,
              value: deniedRecord,
            });
          }
          options.onOutcome?.(toolCallId, outcome);
          return toPermissionHandlerResult(outcome, gate.reason);
        }
        // gate.type === 'suspended': fall through to pending pause tracking below.
      }

      // 3. Persist pending approval record with idempotent correlation ID.
      const pending: PendingDroidApproval = existing ?? {
        correlationId,
        sessionId: params.sessionId,
        toolCallId,
        toolName,
        confirmationType,
        input: inputJson,
        status: 'pending',
        outcome: null,
        reason: null,
      };
      this.records.set(correlationId, pending);
      if (this.store) {
        await this.store.set({
          key: `${APPROVAL_STORE_PREFIX}${correlationId}`,
          value: pending,
        });
      }
      this.onApprovalRequested?.(pending);

      if (this.mode === 'suspend') {
        throw new ApprovalPauseError({ correlationId, toolCallId, toolName });
      }

      // 4. Await human decision in-process (supports abort cancellation).
      const result = await new Promise<RequestPermissionHandlerResult>((resolve, reject) => {
        const list = this.waiters.get(correlationId) ?? [];
        const entry = { resolve, reject };
        list.push(entry);
        this.waiters.set(correlationId, list);

        const signal = options?.abortSignal;
        if (signal) {
          const onAbort = () => {
            const current = this.waiters.get(correlationId);
            if (current) {
              const filtered = current.filter((item) => item !== entry);
              if (filtered.length === 0) {
                this.waiters.delete(correlationId);
              } else {
                this.waiters.set(correlationId, filtered);
              }
            }
            resolve(
              toPermissionHandlerResult(
                ToolConfirmationOutcome.Cancel,
                'Approval cancelled by abort signal',
              ),
            );
          };
          if (signal.aborted) {
            onAbort();
          } else {
            signal.addEventListener('abort', onAbort, { once: true });
          }
        }
      });

      const resolvedOutcome =
        typeof result === 'string' ? result : result.selectedOption;
      options?.onOutcome?.(toolCallId, resolvedOutcome as ToolConfirmationOutcome);
      return result;
    };
  }

  private hydrateFromStore(): void {
    if (!this.store) {
      return;
    }
    const keys = this.store.keys({ prefix: APPROVAL_STORE_PREFIX });
    for (const key of keys) {
      const stored = this.store.get<PendingDroidApproval>({ key });
      if (stored && typeof stored.correlationId === 'string') {
        this.records.set(stored.correlationId, stored);
      }
    }
  }
}

function toPermissionHandlerResult(
  outcome: ToolConfirmationOutcome,
  comment?: string,
): RequestPermissionHandlerResult {
  // PublicPermissionSelection excludes ProceedEdit without editedSpecContent;
  // map to the standard object/string union accepted by @factory/droid-sdk.
  const selected = (
    outcome === ToolConfirmationOutcome.ProceedEdit
      ? ToolConfirmationOutcome.ProceedOnce
      : outcome
  ) as Exclude<
    RequestPermissionHandlerResult,
    { readonly selectedOption: unknown }
  >;

  if (comment) {
    return {
      selectedOption: selected,
      comment,
    };
  }
  return selected;
}

function toJsonValue(value: unknown): JSONValue {
  if (
    value === null ||
    typeof value === 'string' ||
    typeof value === 'number' ||
    typeof value === 'boolean'
  ) {
    return value;
  }
  if (Array.isArray(value)) {
    return value.map((item) => toJsonValue(item));
  }
  if (typeof value === 'object') {
    const out: JSONObject = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (v !== undefined) {
        out[k] = toJsonValue(v);
      }
    }
    return out;
  }
  return String(value);
}
