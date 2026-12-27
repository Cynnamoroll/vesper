import { randomUUID } from 'node:crypto';
import {
  ApprovalPauseError,
  assertFactoryProjectRulesPreserved,
  createDroidEventMapper,
  createNodeDroidSessionFactory,
  DroidApprovalBridge,
  enforceAutonomyCeiling,
  type DroidAutonomyLevel,
  type DroidCreateSessionRequest,
  type DroidSandboxRunner,
  type DroidSessionFactory,
  type DroidSessionLike,
  type PendingDroidApproval,
} from '@vesper/harness-droid';
import type { DroidExtensionConfig } from '../extension.js';
import {
  computeWorkflowStepKey,
  getDefaultCheckpointStore,
  type DroidCheckpointStore,
  type DroidCheckpointUsage,
  type DroidPendingApprovalCheckpoint,
  type DroidWorkflowCheckpoint,
} from './checkpoint-store.js';
import { approveDroidRunCheckpoint } from './droid-run-approval.js';
import type {
  DroidRunInput,
  DroidRunOutput,
} from '../tools/droid_run.js';

export interface DroidStepExecutionContext {
  readonly sessionId: string;
  readonly callId: string;
  readonly stepKey?: string;
  readonly runId?: string;
  readonly input: DroidRunInput;
  readonly config: DroidExtensionConfig;
  readonly checkpointStore?: DroidCheckpointStore;
  readonly sessionFactory?: DroidSessionFactory;
  readonly sandboxRunner?: DroidSandboxRunner;
  readonly abortSignal?: AbortSignal;
  readonly now?: () => string;
}

export interface DroidRecordApprovalStepContext {
  readonly checkpointStore?: DroidCheckpointStore;
  readonly stepKey: string;
  readonly approved: boolean;
  readonly reason?: string;
  readonly maxAutonomyCeiling: DroidAutonomyLevel;
  readonly now?: () => string;
}

/**
 * Durable `"use step"` helper that executes or resumes a Factory Droid session
 * using idempotent checkpoint lookup so workflow restarts resume via
 * `resumeSession(sessionId)` instead of duplicating side effects.
 */
export async function executeOrResumeDroidStep(
  params: DroidStepExecutionContext,
): Promise<DroidRunOutput> {
  'use step';

  const checkpointStore = params.checkpointStore ?? getDefaultCheckpointStore();
  const sessionFactory = params.sessionFactory ?? createNodeDroidSessionFactory();
  const now = params.now ?? (() => new Date().toISOString());

  const stepKey =
    params.stepKey ??
    params.input.stepKey ??
    computeWorkflowStepKey({
      sessionId: params.sessionId,
      callId: params.callId,
      task: params.input.task,
    });
  const runId = params.runId ?? `eve_run_${params.callId || randomUUID()}`;

  const existing = await checkpointStore.get(stepKey);

  // Idempotent retry: if this stepKey already completed, return the stored result
  // without re-opening a Droid session or duplicating commits/side effects.
  if (existing?.status === 'completed') {
    return {
      status: 'completed',
      stepKey: existing.stepKey,
      runId: existing.runId,
      sessionId: existing.sessionId,
      sandboxId: existing.sandboxId,
      resumedFromCheckpoint: true,
      replayedCompletedResult: true,
      diff: existing.diff ?? null,
      commitSha: existing.commitSha,
      branch: existing.branch ?? null,
      prUrl: existing.prUrl ?? null,
      usage: existing.usage ?? { inputTokens: 0, outputTokens: 0, totalTokens: 0 },
      traceId: existing.traceId ?? 'unknown-trace',
      summary: existing.summary ?? null,
      pendingApproval: existing.pendingApproval,
    };
  }

  const requestedAutonomy: DroidAutonomyLevel =
    params.input.autonomy ?? params.config.defaultAutonomy;
  const effectiveAutonomy = enforceAutonomyCeiling(
    requestedAutonomy,
    params.config.maxAutonomyCeiling,
  );
  const resolvedModel = params.input.model ?? params.config.model;
  const workDir =
    params.input.cwd ?? params.sandboxRunner?.defaultWorkingDirectory ?? '/workspace';

  const approvalBridge = new DroidApprovalBridge({
    maxAutonomyCeiling: params.config.maxAutonomyCeiling,
    mode: 'suspend',
  });

  // Restore any previously recorded approval decision (persisted across restart).
  if (existing?.pendingApproval) {
    const restored: PendingDroidApproval = {
      correlationId: existing.pendingApproval.correlationId,
      sessionId: existing.sessionId,
      toolCallId: existing.pendingApproval.toolCallId,
      toolName: existing.pendingApproval.toolName,
      confirmationType: 'exec',
      input: (existing.pendingApproval.input ?? {}) as PendingDroidApproval['input'],
      status: existing.pendingApproval.status,
      outcome: existing.pendingApproval.outcome ?? null,
      reason: existing.pendingApproval.reason ?? null,
    };
    approvalBridge.restoreState([restored]);
  }

  const mapper = createDroidEventMapper({
    sessionId: existing?.sessionId ?? runId,
    model: resolvedModel,
    autonomy: effectiveAutonomy,
    emitOtelSpans: params.config.emitOtelSpans,
  });

  const permissionHandler = approvalBridge.createPermissionHandler({
    onOutcome: (toolCallId, outcome) => {
      mapper.recordApprovalOutcome(toolCallId, String(outcome));
    },
    abortSignal: params.abortSignal,
  });

  let droidSession: DroidSessionLike | undefined;
  const resumedFromCheckpoint = Boolean(existing?.sessionId);

  try {
    if (existing?.sessionId) {
      droidSession = await sessionFactory.resumeSession(
        existing.sessionId,
        {
          permissionHandler,
          abortSignal: params.abortSignal,
        },
      );
    } else {
      const createRequest: DroidCreateSessionRequest = {
        cwd: workDir,
        modelId: resolvedModel,
        autonomyLevel: effectiveAutonomy,
        systemPrompt: params.input.appendInstructions
          ? {
              type: 'preset',
              preset: 'droid',
              append: params.input.appendInstructions,
            }
          : undefined,
        permissionHandler,
        disableBuiltinSkills: false,
        abortSignal: params.abortSignal,
      };
      assertFactoryProjectRulesPreserved(createRequest, true);
      droidSession = await sessionFactory.createSession(createRequest);
    }

    const traceId = existing?.traceId ?? mapper.getTraceId();
    const initialGit = await collectGitMetadata(params.sandboxRunner);
    const sandboxId = params.sandboxRunner?.id ?? existing?.sandboxId ?? null;

    await checkpointStore.set({
      stepKey,
      runId: existing?.runId ?? runId,
      sessionId: droidSession.id,
      sandboxId,
      commitSha: initialGit.commitSha ?? existing?.commitSha ?? null,
      diff: existing?.diff ?? null,
      branch: initialGit.branch ?? existing?.branch ?? null,
      prUrl: existing?.prUrl ?? null,
      pendingApproval: existing?.pendingApproval ?? null,
      status: 'running',
      traceId,
      usage: existing?.usage ?? null,
      sideEffectKeys: existing?.sideEffectKeys ?? [],
      summary: existing?.summary ?? null,
      error: null,
      updatedAt: now(),
    });

    const summaryChunks: string[] = [];
    let prUrl: string | null = existing?.prUrl ?? null;

    const stream = droidSession.stream(params.input.task, {
      includePartialMessages: true,
      abortSignal: params.abortSignal,
    });

    try {
      for await (const event of stream) {
        const mapped = mapper.mapEvent(event);
        for (const part of mapped.parts) {
          if (part.type === 'text-delta' && part.delta) {
            summaryChunks.push(part.delta);
            const matchedPr = part.delta.match(
              /https:\/\/github\.com\/[^\s)]+\/pull\/\d+/,
            );
            if (matchedPr) {
              prUrl = matchedPr[0];
            }
          }
        }
      }
    } catch (error) {
      if (error instanceof ApprovalPauseError) {
        const pausedRecord = approvalBridge.getApproval(error.correlationId);
        const pausedGit = await collectGitMetadata(params.sandboxRunner);
        const usage = extractUsage(mapper.getUsage());
        const pendingApproval: DroidPendingApprovalCheckpoint = {
          correlationId: error.correlationId,
          toolCallId: error.toolCallId,
          toolName: error.toolName,
          input: pausedRecord?.input ?? {},
          status: 'pending',
          outcome: null,
          reason: null,
          requestedAt: now(),
          resolvedAt: null,
        };

        await checkpointStore.set({
          stepKey,
          runId: existing?.runId ?? runId,
          sessionId: droidSession.id,
          sandboxId,
          commitSha: pausedGit.commitSha ?? existing?.commitSha ?? null,
          diff: pausedGit.diff ?? existing?.diff ?? null,
          branch: pausedGit.branch ?? existing?.branch ?? null,
          prUrl,
          pendingApproval,
          status: 'paused_approval',
          traceId,
          usage,
          sideEffectKeys: existing?.sideEffectKeys ?? [],
          summary: summaryChunks.length > 0 ? summaryChunks.join('') : null,
          error: null,
          updatedAt: now(),
        });

        return {
          status: 'paused_approval',
          stepKey,
          runId: existing?.runId ?? runId,
          sessionId: droidSession.id,
          sandboxId,
          resumedFromCheckpoint,
          replayedCompletedResult: false,
          diff: pausedGit.diff ?? existing?.diff ?? null,
          commitSha: pausedGit.commitSha ?? existing?.commitSha ?? null,
          branch: pausedGit.branch ?? existing?.branch ?? null,
          prUrl,
          usage,
          traceId,
          summary: summaryChunks.length > 0 ? summaryChunks.join('') : null,
          pendingApproval,
        };
      }

      const errorMessage = error instanceof Error ? error.message : String(error);
      const usage = extractUsage(mapper.getUsage());
      const failedGit = await collectGitMetadata(params.sandboxRunner);

      await checkpointStore.set({
        stepKey,
        runId: existing?.runId ?? runId,
        sessionId: droidSession.id,
        sandboxId,
        commitSha: failedGit.commitSha ?? existing?.commitSha ?? null,
        diff: failedGit.diff ?? existing?.diff ?? null,
        branch: failedGit.branch ?? existing?.branch ?? null,
        prUrl,
        pendingApproval: existing?.pendingApproval ?? null,
        status: 'failed',
        traceId,
        usage,
        sideEffectKeys: existing?.sideEffectKeys ?? [],
        summary: summaryChunks.length > 0 ? summaryChunks.join('') : null,
        error: errorMessage,
        updatedAt: now(),
      });

      return {
        status: 'failed',
        stepKey,
        runId: existing?.runId ?? runId,
        sessionId: droidSession.id,
        sandboxId,
        resumedFromCheckpoint,
        replayedCompletedResult: false,
        diff: failedGit.diff ?? existing?.diff ?? null,
        commitSha: failedGit.commitSha ?? existing?.commitSha ?? null,
        branch: failedGit.branch ?? existing?.branch ?? null,
        prUrl,
        usage,
        traceId,
        summary: summaryChunks.length > 0 ? summaryChunks.join('') : null,
        pendingApproval: existing?.pendingApproval ?? null,
        error: errorMessage,
      };
    }

    const finalGit = await collectGitMetadata(params.sandboxRunner);
    const usage = extractUsage(mapper.getUsage());
    const summary = summaryChunks.length > 0 ? summaryChunks.join('') : null;

    await checkpointStore.set({
      stepKey,
      runId: existing?.runId ?? runId,
      sessionId: droidSession.id,
      sandboxId,
      commitSha: finalGit.commitSha ?? existing?.commitSha ?? null,
      diff: finalGit.diff ?? existing?.diff ?? null,
      branch: finalGit.branch ?? existing?.branch ?? null,
      prUrl,
      pendingApproval: existing?.pendingApproval ?? null,
      status: 'completed',
      traceId,
      usage,
      sideEffectKeys: existing?.sideEffectKeys ?? [],
      summary,
      error: null,
      updatedAt: now(),
    });

    return {
      status: 'completed',
      stepKey,
      runId: existing?.runId ?? runId,
      sessionId: droidSession.id,
      sandboxId,
      resumedFromCheckpoint,
      replayedCompletedResult: false,
      diff: finalGit.diff ?? existing?.diff ?? null,
      commitSha: finalGit.commitSha ?? existing?.commitSha ?? null,
      branch: finalGit.branch ?? existing?.branch ?? null,
      prUrl,
      usage,
      traceId,
      summary,
      pendingApproval: existing?.pendingApproval ?? null,
    };
  } finally {
    mapper.finish();
    if (droidSession) {
      await droidSession.detach();
    }
  }
}

export async function recordApprovalDecisionStep(
  params: DroidRecordApprovalStepContext,
): Promise<DroidWorkflowCheckpoint> {
  'use step';

  return approveDroidRunCheckpoint({
    checkpointStore: params.checkpointStore ?? getDefaultCheckpointStore(),
    stepKey: params.stepKey,
    approved: params.approved,
    reason: params.reason,
    maxAutonomyCeiling: params.maxAutonomyCeiling,
    now: params.now ?? (() => new Date().toISOString()),
  });
}

function extractUsage(usage: {
  readonly inputTokens?: { readonly total?: number };
  readonly outputTokens?: { readonly total?: number };
}): DroidCheckpointUsage {
  const inputTokens = usage.inputTokens?.total ?? 0;
  const outputTokens = usage.outputTokens?.total ?? 0;
  return {
    inputTokens,
    outputTokens,
    totalTokens: inputTokens + outputTokens,
  };
}

async function collectGitMetadata(runner?: DroidSandboxRunner): Promise<{
  readonly commitSha: string | null;
  readonly diff: string | null;
  readonly branch: string | null;
}> {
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
    // Non-git workspace.
  }

  try {
    const branchRes = await runner.run({
      command: 'git rev-parse --abbrev-ref HEAD',
    });
    if (branchRes.exitCode === 0 && branchRes.stdout.trim().length > 0) {
      branch = branchRes.stdout.trim();
    }
  } catch {
    // Best effort.
  }

  try {
    const diffRes = await runner.run({ command: 'git diff HEAD' });
    if (diffRes.exitCode === 0) {
      diff = diffRes.stdout;
    }
  } catch {
    // Best effort.
  }

  return { commitSha, diff, branch };
}
