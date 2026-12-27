import type { WorkflowToolContext } from 'eve/tools';
import extension, { type DroidExtensionConfig } from '../extension.js';
import type {
  DroidRunInput,
  DroidRunOutput,
  DroidRunToolDependencies,
} from '../tools/droid_run.js';
import {
  executeOrResumeDroidStep,
  recordApprovalDecisionStep,
} from './droid-run-steps.js';

export async function executeDroidRunWorkflow(
  input: DroidRunInput,
  ctx: WorkflowToolContext,
  deps: DroidRunToolDependencies = {},
): Promise<DroidRunOutput> {
  'use workflow';

  const config: DroidExtensionConfig = {
    ...extension.config,
    ...(deps.config ?? {}),
  };

  let result = await executeOrResumeDroidStep({
    sessionId: ctx.session.id,
    callId: ctx.callId,
    input,
    config,
    ...(deps.checkpointStore ? { checkpointStore: deps.checkpointStore } : {}),
    ...(deps.sessionFactory ? { sessionFactory: deps.sessionFactory } : {}),
    ...(deps.sandboxRunner ? { sandboxRunner: deps.sandboxRunner } : {}),
    ...(ctx.abortSignal ? { abortSignal: ctx.abortSignal } : {}),
    ...(deps.now ? { now: deps.now } : {}),
  });

  if (
    result.status === 'paused_approval' &&
    result.pendingApproval &&
    !input.suspendOnApproval
  ) {
    const answer = await ctx.ask({
      title: `Approve Factory Droid action: ${result.pendingApproval.toolName}`,
      prompt: `Factory Droid paused on "${result.pendingApproval.toolName}" (correlation ${result.pendingApproval.correlationId}). Approve to resume session ${result.sessionId}?`,
      options: [
        { id: 'approve', label: 'Approve once' },
        { id: 'deny', label: 'Deny action' },
      ],
    });

    if (answer.status === 'unavailable') {
      return result;
    }

    const approved =
      answer.status === 'answered' && answer.optionId === 'approve';
    const reason =
      answer.status === 'answered'
        ? answer.text
        : 'Approval request cancelled';

    await recordApprovalDecisionStep({
      ...(deps.checkpointStore ? { checkpointStore: deps.checkpointStore } : {}),
      stepKey: result.stepKey,
      approved,
      reason,
      maxAutonomyCeiling: config.maxAutonomyCeiling,
      ...(deps.now ? { now: deps.now } : {}),
    });

    result = await executeOrResumeDroidStep({
      sessionId: ctx.session.id,
      callId: ctx.callId,
      stepKey: result.stepKey,
      runId: result.runId,
      input,
      config,
      ...(deps.checkpointStore ? { checkpointStore: deps.checkpointStore } : {}),
      ...(deps.sessionFactory ? { sessionFactory: deps.sessionFactory } : {}),
      ...(deps.sandboxRunner ? { sandboxRunner: deps.sandboxRunner } : {}),
      ...(ctx.abortSignal ? { abortSignal: ctx.abortSignal } : {}),
      ...(deps.now ? { now: deps.now } : {}),
    });
  }

  return result;
}
