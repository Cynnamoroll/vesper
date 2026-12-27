import { ToolConfirmationOutcome } from '@factory/droid-sdk/node';
import {
  assertOutcomeWithinCeiling,
  type DroidAutonomyLevel,
} from '@vesper/harness-droid';
import type {
  DroidCheckpointStore,
  DroidWorkflowCheckpoint,
} from './checkpoint-store.js';

/**
 * Maps an eve human approval decision into Factory Droid's
 * `ToolConfirmationOutcome`, strictly enforcing `maxAutonomyCeiling`.
 */
export function mapEveApprovalToDroidOutcome(
  decision: {
    readonly approved: boolean;
    readonly requestedOutcome?: ToolConfirmationOutcome;
  },
  maxAutonomyCeiling: DroidAutonomyLevel,
): ToolConfirmationOutcome {
  if (!decision.approved) {
    return ToolConfirmationOutcome.Cancel;
  }
  const desired = decision.requestedOutcome ?? ToolConfirmationOutcome.ProceedOnce;
  return assertOutcomeWithinCeiling(desired, maxAutonomyCeiling);
}

/**
 * Records a human approval or denial decision directly against a persisted
 * durable checkpoint so a fresh process/workflow execution can resume via
 * `resumeSession(sessionId)` after restart.
 */
export async function approveDroidRunCheckpoint(params: {
  readonly checkpointStore: DroidCheckpointStore;
  readonly stepKey: string;
  readonly approved: boolean;
  readonly requestedOutcome?: ToolConfirmationOutcome;
  readonly reason?: string;
  readonly maxAutonomyCeiling?: DroidAutonomyLevel;
  readonly now?: () => string;
}): Promise<DroidWorkflowCheckpoint> {
  const existing = await params.checkpointStore.get(params.stepKey);
  if (!existing) {
    throw new Error(`No checkpoint found for stepKey "${params.stepKey}".`);
  }
  if (!existing.pendingApproval) {
    throw new Error(
      `Checkpoint "${params.stepKey}" has no pending approval to resolve.`,
    );
  }

  const ceiling = params.maxAutonomyCeiling ?? 'medium';
  const outcome = mapEveApprovalToDroidOutcome(
    {
      approved: params.approved,
      requestedOutcome: params.requestedOutcome,
    },
    ceiling,
  );
  const timestamp = params.now?.() ?? new Date().toISOString();

  return params.checkpointStore.update(params.stepKey, (current) => {
    if (!current || !current.pendingApproval) {
      throw new Error(
        `Checkpoint "${params.stepKey}" disappeared while recording approval.`,
      );
    }
    return {
      ...current,
      pendingApproval: {
        ...current.pendingApproval,
        status: params.approved ? 'approved' : 'denied',
        outcome,
        reason: params.reason ?? null,
        resolvedAt: timestamp,
      },
      updatedAt: timestamp,
    };
  });
}
