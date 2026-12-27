import { defineTool, type ToolContext } from 'eve/tools';
import { z } from 'zod';
import {
  getDefaultCheckpointStore,
  type DroidCheckpointStore,
  type DroidCheckpointStatus,
  type DroidCheckpointUsage,
  type DroidPendingApprovalCheckpoint,
} from '../lib/checkpoint-store.js';

export const droidStatusInputSchema = z.object({
  /** Idempotent workflow step key to inspect. */
  stepKey: z.string().min(1).optional(),
  /** Factory Droid session ID to inspect when `stepKey` is not supplied. */
  sessionId: z.string().min(1).optional(),
  /** Vercel Sandbox ID to inspect when neither `stepKey` nor `sessionId` is supplied. */
  sandboxId: z.string().min(1).optional(),
});

export type DroidStatusInput = z.infer<typeof droidStatusInputSchema>;

export interface DroidStatusOutput {
  readonly found: boolean;
  readonly status: DroidCheckpointStatus | 'not_found';
  readonly stepKey: string | null;
  readonly runId: string | null;
  readonly sessionId: string | null;
  readonly sandboxId: string | null;
  readonly commitSha: string | null;
  readonly branch: string | null;
  readonly prUrl: string | null;
  readonly pendingApproval: DroidPendingApprovalCheckpoint | null;
  readonly traceId: string | null;
  readonly usage: DroidCheckpointUsage | null;
  readonly updatedAt: string | null;
  readonly error: string | null;
}

export interface DroidStatusToolDependencies {
  readonly checkpointStore?: DroidCheckpointStore;
}

/**
 * Creates the read-only `droid_status` tool inspecting durable Factory Droid
 * workflow checkpoints (`sessionId`, `commitSha`, pending approvals, and trace ID).
 */
export function createDroidStatusTool(deps: DroidStatusToolDependencies = {}) {
  const tool = defineTool({
    title: 'Droid Run Status',
    description:
      'Inspects the durable status of a Factory Droid workflow run, including its checkpointed sessionId, commitSha, pending approvals, and Agent Runs trace ID.',
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
    inputSchema: droidStatusInputSchema,
    async execute(
      input: DroidStatusInput,
      _ctx: ToolContext,
    ): Promise<DroidStatusOutput> {
      const store = deps.checkpointStore ?? getDefaultCheckpointStore();

      let checkpoint = input.stepKey
        ? await store.get(input.stepKey)
        : undefined;

      if (!checkpoint && input.sessionId) {
        checkpoint = await store.findBySessionId(input.sessionId);
      }

      if (!checkpoint && input.sandboxId) {
        checkpoint = await store.findBySandboxId(input.sandboxId);
      }

      if (!checkpoint) {
        return {
          found: false,
          status: 'not_found',
          stepKey: input.stepKey ?? null,
          runId: null,
          sessionId: input.sessionId ?? null,
          sandboxId: input.sandboxId ?? null,
          commitSha: null,
          branch: null,
          prUrl: null,
          pendingApproval: null,
          traceId: null,
          usage: null,
          updatedAt: null,
          error: null,
        };
      }

      return {
        found: true,
        status: checkpoint.status,
        stepKey: checkpoint.stepKey,
        runId: checkpoint.runId,
        sessionId: checkpoint.sessionId,
        sandboxId: checkpoint.sandboxId,
        commitSha: checkpoint.commitSha,
        branch: checkpoint.branch ?? null,
        prUrl: checkpoint.prUrl ?? null,
        pendingApproval: checkpoint.pendingApproval,
        traceId: checkpoint.traceId,
        usage: checkpoint.usage ?? null,
        updatedAt: checkpoint.updatedAt,
        error: checkpoint.error ?? null,
      };
    },
  });

  return tool as Omit<typeof tool, 'execute'> & {
    execute(input: DroidStatusInput, ctx: ToolContext): Promise<DroidStatusOutput>;
  };
}

export const droidStatusTool = createDroidStatusTool();

export default droidStatusTool;
