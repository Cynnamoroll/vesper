import { defineWorkflowTool, type WorkflowToolContext } from 'eve/tools';
import {
  always,
  auto,
  once,
  type ApprovalPolicy,
} from 'eve/tools/approval';
import type {
  DroidSandboxRunner,
  DroidSessionFactory,
} from '@vesper/harness-droid/types';
import { z } from 'zod';
import extension, {
  type DroidExtensionApprovalPolicy,
  type DroidExtensionConfig,
} from '../extension.js';
import type {
  DroidCheckpointStore,
  DroidCheckpointUsage,
  DroidPendingApprovalCheckpoint,
} from '../lib/checkpoint-store.js';
import { executeDroidRunWorkflow } from '../lib/droid-run-workflow.js';

export const droidRunInputSchema = z.object({
  /** Natural-language engineering task for Factory Droid to execute. */
  task: z.string().min(1),
  /** Optional working directory inside the sandbox. */
  cwd: z.string().min(1).optional(),
  /** Optional explicit idempotent step key (defaults to hash of sessionId + callId). */
  stepKey: z.string().min(1).optional(),
  /** Optional requested autonomy level (enforced against `maxAutonomyCeiling`). */
  autonomy: z.enum(['off', 'low', 'medium', 'high']).optional(),
  /** Optional model override (e.g. Vercel AI Gateway model ID). */
  model: z.string().min(1).optional(),
  /** Optional additional instructions appended to the `droid` system preset. */
  appendInstructions: z.string().optional(),
  /**
   * When `true`, pauses immediately and returns the pending approval checkpoint
   * instead of blocking inside `ctx.ask(...)` (useful for cross-process / webhook resume).
   */
  suspendOnApproval: z.boolean().optional(),
});

export type DroidRunInput = z.infer<typeof droidRunInputSchema>;

export interface DroidRunOutput {
  readonly status: 'completed' | 'paused_approval' | 'failed';
  readonly stepKey: string;
  readonly runId: string;
  readonly sessionId: string;
  readonly sandboxId: string | null;
  readonly resumedFromCheckpoint: boolean;
  readonly replayedCompletedResult: boolean;
  readonly diff: string | null;
  readonly commitSha: string | null;
  readonly branch: string | null;
  readonly prUrl: string | null;
  readonly usage: DroidCheckpointUsage;
  readonly traceId: string;
  readonly summary: string | null;
  readonly pendingApproval: DroidPendingApprovalCheckpoint | null;
  readonly error?: string;
}

export interface DroidRunToolDependencies {
  readonly config?: Partial<DroidExtensionConfig>;
  readonly checkpointStore?: DroidCheckpointStore;
  readonly sessionFactory?: DroidSessionFactory;
  readonly sandboxRunner?: DroidSandboxRunner;
  readonly now?: () => string;
}

/**
 * Builds an `eve/tools/approval` policy matching the extension's configured
 * `approvalPolicy` (`"auto" | "always" | "once"`).
 */
export function buildDroidToolApprovalPolicy(
  policy: DroidExtensionApprovalPolicy = 'auto',
): ApprovalPolicy<DroidRunInput> {
  switch (policy) {
    case 'always':
      return always<DroidRunInput>();
    case 'once':
      return once<DroidRunInput>();
    case 'auto':
      return auto<DroidRunInput>({
        instructions:
          'Approve bounded coding tasks in isolated workspaces. Require explicit human approval for git push, destructive shell operations, production deployments, or credential modifications.',
        criteria: {
          clear: 'Scoped read, edit, or test task within the repository sandbox.',
          caution:
            'Task requests git push, destructive commands, external side effects, or autonomy elevation.',
        },
      });
  }
}

export const droidRunTool = defineWorkflowTool({
  description:
    'Runs an autonomous Factory Droid coding task inside a durable Vercel workflow with idempotent checkpoints, approval gating, verified diff capture, and Agent Runs trace correlation.',
  inputSchema: droidRunInputSchema,
  approval: buildDroidToolApprovalPolicy(extension.config.approvalPolicy),
  execute: executeDroidRunWorkflow,
});

type DroidRunWorkflowTool = Omit<typeof droidRunTool, 'execute'> & {
  execute(input: DroidRunInput, ctx: WorkflowToolContext): Promise<DroidRunOutput>;
};

/**
 * Factory creating a dependency-injected wrapper around the top-level
 * `droid_run` workflow tool (`defineWorkflowTool`) with injectable checkpoint
 * store, session factory, and sandbox runner.
 */
export function createDroidRunTool(
  deps: DroidRunToolDependencies = {},
): DroidRunWorkflowTool {
  const approvalPolicy =
    deps.config?.approvalPolicy ?? extension.config.approvalPolicy;

  return {
    ...droidRunTool,
    approval: buildDroidToolApprovalPolicy(approvalPolicy),
    execute(
      input: DroidRunInput,
      ctx: WorkflowToolContext,
    ): Promise<DroidRunOutput> {
      return executeDroidRunWorkflow(input, ctx, deps);
    },
  } as DroidRunWorkflowTool;
}

export default droidRunTool;
