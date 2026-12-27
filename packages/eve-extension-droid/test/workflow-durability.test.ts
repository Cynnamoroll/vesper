import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  ToolConfirmationOutcome,
  ToolConfirmationType,
  type RequestPermissionRequestParams,
} from '@factory/droid-sdk/node';
import {
  AutonomyCeilingError,
  type DroidCreateSessionRequest,
  type DroidEventInput,
  type DroidResumeSessionRequest,
  type DroidSandboxRunner,
  type DroidSessionFactory,
  type DroidSessionLike,
} from '@vesper/harness-droid';
import type { WorkflowToolContext } from 'eve/tools';
import { FileDroidCheckpointStore } from '../extension/lib/checkpoint-store.js';
import {
  approveDroidRunCheckpoint,
  mapEveApprovalToDroidOutcome,
} from '../extension/lib/droid-run-approval.js';
import {
  buildDroidToolApprovalPolicy,
  createDroidRunTool,
} from '../extension/tools/droid_run.js';
import { createDroidStatusTool } from '../extension/tools/droid_status.js';

function createStubWorkflowContext(
  overrides: Partial<WorkflowToolContext> = {},
): WorkflowToolContext {
  const controller = new AbortController();
  return {
    callId: 'call_durability_001',
    toolName: 'droid_run',
    abortSignal: controller.signal,
    session: {
      id: 'eve_sess_001',
    } as WorkflowToolContext['session'],
    channel: {} as WorkflowToolContext['channel'],
    agents: {},
    agent: (() => {
      throw new Error('Not used in unit test');
    }) as WorkflowToolContext['agent'],
    ask: (async () => ({ status: 'unavailable' as const })) as WorkflowToolContext['ask'],
    getSandbox: (async () => null) as unknown as WorkflowToolContext['getSandbox'],
    getToken: (async () => {
      throw new Error('Not used in unit test');
    }) as WorkflowToolContext['getToken'],
    requireAuth: (() => {
      throw new Error('Not used in unit test');
    }) as WorkflowToolContext['requireAuth'],
    to: (() => {
      throw new Error('Not used in unit test');
    }) as WorkflowToolContext['to'],
    ...overrides,
  };
}

function createMockSandboxRunner(state: {
  commitSha: string;
  diff: string;
  branch: string;
}): DroidSandboxRunner {
  return {
    id: 'sbx_vesper_durable_01',
    defaultWorkingDirectory: '/workspace',
    async run({ command }) {
      if (command.includes('git rev-parse --abbrev-ref HEAD')) {
        return { exitCode: 0, stdout: `${state.branch}\n`, stderr: '' };
      }
      if (command.includes('git rev-parse HEAD')) {
        return { exitCode: 0, stdout: `${state.commitSha}\n`, stderr: '' };
      }
      if (command.includes('git diff')) {
        return { exitCode: 0, stdout: state.diff, stderr: '' };
      }
      return { exitCode: 0, stdout: '', stderr: '' };
    },
  };
}

function makeExecPermissionParams(
  sessionId: string,
  toolCallId: string,
  command: string,
): RequestPermissionRequestParams & { sessionId: string } {
  return {
    sessionId,
    options: [
      { value: ToolConfirmationOutcome.ProceedOnce, label: 'Proceed once' },
      { value: ToolConfirmationOutcome.Cancel, label: 'Cancel' },
    ],
    toolUses: [
      {
        confirmationType: ToolConfirmationType.Execute,
        details: {
          type: ToolConfirmationType.Execute,
          command,
          fullCommand: command,
        },
        toolUse: {
          type: 'tool_use' as RequestPermissionRequestParams['toolUses'][number]['toolUse']['type'],
          id: toolCallId,
          name: 'Execute',
          input: { command },
        },
      },
    ],
  };
}

describe('durable droid_run pause -> restart -> approval -> resumeSession', () => {
  const tempDirs: string[] = [];

  afterEach(async () => {
    for (const dir of tempDirs.splice(0)) {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('pauses on sensitive action, survives simulated process restart, resumes via resumeSession(sessionId), and does not duplicate side effects', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'vesper-checkpoint-'));
    tempDirs.push(dir);
    const checkpointFile = join(dir, 'checkpoints.json');

    const sandboxState = {
      commitSha: '1111111111111111111111111111111111111111',
      diff: 'diff --git a/src/app.ts b/src/app.ts\n+export const ok = true;\n',
      branch: 'feat/durable-droid',
    };
    const sandboxRunner = createMockSandboxRunner(sandboxState);

    // Track side effects and session lifecycle calls across simulated processes.
    let createSessionCalls = 0;
    let resumeSessionCalls = 0;
    let gitPushExecutions = 0;
    let lastResumedSessionId: string | undefined;

    const makeSessionFactory = (): DroidSessionFactory => ({
      async createSession(
        req: DroidCreateSessionRequest,
      ): Promise<DroidSessionLike> {
        createSessionCalls += 1;
        const sessionId = 'droid_sess_durable_42';
        return {
          id: sessionId,
          cwd: req.cwd,
          async *stream(): AsyncIterable<DroidEventInput> {
            yield {
              type: 'assistant_text_delta',
              messageId: 'msg_1',
              blockIndex: 0,
              text: 'Prepared commit and requesting git push approval.',
            };
            // Triggers permission callback -> suspends workflow via ApprovalPauseError.
            await req.permissionHandler?.(
              makeExecPermissionParams(
                sessionId,
                'tool_push_01',
                'git push origin feat/durable-droid',
              ),
            );
          },
          async interrupt() {},
          async detach() {},
          async close() {},
        };
      },
      async resumeSession(
        sessionId: string,
        req?: DroidResumeSessionRequest,
      ): Promise<DroidSessionLike> {
        resumeSessionCalls += 1;
        lastResumedSessionId = sessionId;
        return {
          id: sessionId,
          cwd: '/workspace',
          async *stream(): AsyncIterable<DroidEventInput> {
            const decision = await req?.permissionHandler?.(
              makeExecPermissionParams(
                sessionId,
                'tool_push_01',
                'git push origin feat/durable-droid',
              ),
            );
            const selected =
              typeof decision === 'string' ? decision : decision?.selectedOption;
            if (selected === ToolConfirmationOutcome.ProceedOnce) {
              gitPushExecutions += 1;
              sandboxState.commitSha =
                '2222222222222222222222222222222222222222';
            }
            yield {
              type: 'assistant_text_delta',
              messageId: 'msg_2',
              blockIndex: 0,
              text: 'Pushed branch and opened https://github.com/vesper/repo/pull/99',
            };
            yield {
              type: 'completion',
              sessionId,
              stopReason: 'end_turn',
              tokenUsage: {
                inputTokens: 420,
                outputTokens: 130,
                cacheCreationTokens: 0,
                cacheReadTokens: 0,
                thinkingTokens: 0,
              },
            };
          },
          async interrupt() {},
          async detach() {},
          async close() {},
        };
      },
    });

    // --- Process 1: starts run and pauses for human approval ---
    const storeProcess1 = new FileDroidCheckpointStore(checkpointFile);
    const toolProcess1 = createDroidRunTool({
      checkpointStore: storeProcess1,
      sessionFactory: makeSessionFactory(),
      sandboxRunner,
      config: {
        defaultAutonomy: 'low',
        maxAutonomyCeiling: 'medium',
        emitOtelSpans: false,
      },
    });

    const ctx1 = createStubWorkflowContext();
    const pausedResult = await toolProcess1.execute(
      {
        task: 'Commit fix and push branch feat/durable-droid',
        stepKey: 'step_durable_git_push_01',
        suspendOnApproval: true,
      },
      ctx1,
    );

    expect(pausedResult.status).toBe('paused_approval');
    expect(pausedResult.sessionId).toBe('droid_sess_durable_42');
    expect(pausedResult.pendingApproval?.toolName).toBe('Execute');
    expect(pausedResult.pendingApproval?.status).toBe('pending');
    expect(createSessionCalls).toBe(1);
    expect(resumeSessionCalls).toBe(0);
    expect(gitPushExecutions).toBe(0);

    // --- Simulated Process Restart: brand new store & tool instances reading from disk ---
    const storeProcess2 = new FileDroidCheckpointStore(checkpointFile);
    const statusTool = createDroidStatusTool({ checkpointStore: storeProcess2 });

    const statusBeforeApproval = await statusTool.execute(
      { stepKey: 'step_durable_git_push_01' },
      {} as never,
    );
    expect(statusBeforeApproval.found).toBe(true);
    expect(statusBeforeApproval.status).toBe('paused_approval');
    expect(statusBeforeApproval.sessionId).toBe('droid_sess_durable_42');
    expect(statusBeforeApproval.commitSha).toBe(
      '1111111111111111111111111111111111111111',
    );
    expect(statusBeforeApproval.traceId).toBe(pausedResult.traceId);

    // Human approves the paused action.
    await approveDroidRunCheckpoint({
      checkpointStore: storeProcess2,
      stepKey: 'step_durable_git_push_01',
      approved: true,
      maxAutonomyCeiling: 'medium',
      reason: 'Approved by maintainer',
    });

    const toolProcess2 = createDroidRunTool({
      checkpointStore: storeProcess2,
      sessionFactory: makeSessionFactory(),
      sandboxRunner,
      config: {
        defaultAutonomy: 'low',
        maxAutonomyCeiling: 'medium',
        emitOtelSpans: false,
      },
    });

    const completedResult = await toolProcess2.execute(
      {
        task: 'Commit fix and push branch feat/durable-droid',
        stepKey: 'step_durable_git_push_01',
      },
      createStubWorkflowContext(),
    );

    expect(completedResult.status).toBe('completed');
    expect(completedResult.resumedFromCheckpoint).toBe(true);
    expect(completedResult.replayedCompletedResult).toBe(false);
    expect(completedResult.sessionId).toBe('droid_sess_durable_42');
    expect(completedResult.commitSha).toBe(
      '2222222222222222222222222222222222222222',
    );
    expect(completedResult.branch).toBe('feat/durable-droid');
    expect(completedResult.prUrl).toBe(
      'https://github.com/vesper/repo/pull/99',
    );
    expect(completedResult.diff).toContain('export const ok = true;');
    expect(completedResult.usage.totalTokens).toBe(550);
    expect(completedResult.traceId).toBe(pausedResult.traceId);

    // Verify resumeSession was used and createSession was NOT called a second time.
    expect(createSessionCalls).toBe(1);
    expect(resumeSessionCalls).toBe(1);
    expect(lastResumedSessionId).toBe('droid_sess_durable_42');
    expect(gitPushExecutions).toBe(1);

    // --- Idempotent retry after completion: must replay cached result without side effects ---
    const storeProcess3 = new FileDroidCheckpointStore(checkpointFile);
    const toolProcess3 = createDroidRunTool({
      checkpointStore: storeProcess3,
      sessionFactory: makeSessionFactory(),
      sandboxRunner,
      config: {
        defaultAutonomy: 'low',
        maxAutonomyCeiling: 'medium',
        emitOtelSpans: false,
      },
    });

    const replayedResult = await toolProcess3.execute(
      {
        task: 'Commit fix and push branch feat/durable-droid',
        stepKey: 'step_durable_git_push_01',
      },
      createStubWorkflowContext(),
    );

    expect(replayedResult.status).toBe('completed');
    expect(replayedResult.replayedCompletedResult).toBe(true);
    expect(replayedResult.sessionId).toBe('droid_sess_durable_42');
    expect(replayedResult.commitSha).toBe(
      '2222222222222222222222222222222222222222',
    );
    // Neither createSession, resumeSession, nor git push executed again!
    expect(createSessionCalls).toBe(1);
    expect(resumeSessionCalls).toBe(1);
    expect(gitPushExecutions).toBe(1);
  });

  it('suspends and resumes inline via eve WorkflowToolContext.ask when a human responds', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'vesper-ask-'));
    tempDirs.push(dir);
    const store = new FileDroidCheckpointStore(join(dir, 'checkpoints.json'));

    let askCount = 0;
    let resumeCalls = 0;

    const factory: DroidSessionFactory = {
      async createSession(req) {
        return {
          id: 'droid_sess_ask_01',
          async *stream(): AsyncIterable<DroidEventInput> {
            await req.permissionHandler?.(
              makeExecPermissionParams(
                'droid_sess_ask_01',
                'tc_rm',
                'git push',
              ),
            );
          },
          async interrupt() {},
          async detach() {},
          async close() {},
        };
      },
      async resumeSession(sessionId, req) {
        resumeCalls += 1;
        return {
          id: sessionId,
          async *stream(): AsyncIterable<DroidEventInput> {
            const decision = await req?.permissionHandler?.(
              makeExecPermissionParams(sessionId, 'tc_rm', 'git push'),
            );
            const outcome =
              typeof decision === 'string' ? decision : decision?.selectedOption;
            yield {
              type: 'assistant_text_delta',
              messageId: 'msg_3',
              blockIndex: 0,
              text: `Resumed with outcome=${outcome}`,
            };
          },
          async interrupt() {},
          async detach() {},
          async close() {},
        };
      },
    };

    const tool = createDroidRunTool({
      checkpointStore: store,
      sessionFactory: factory,
      config: { emitOtelSpans: false, maxAutonomyCeiling: 'medium' },
    });

    const ctx = createStubWorkflowContext({
      ask: (async () => {
        askCount += 1;
        return { status: 'answered' as const, optionId: 'approve', text: 'LGTM' };
      }) as WorkflowToolContext['ask'],
    });

    const result = await tool.execute({ task: 'Push changes' }, ctx);
    expect(askCount).toBe(1);
    expect(resumeCalls).toBe(1);
    expect(result.status).toBe('completed');
    expect(result.summary).toContain(ToolConfirmationOutcome.ProceedOnce);
  });

  it('enforces autonomy ceiling when mapping eve approval decisions and exposes eve/tools/approval policies', () => {
    expect(
      mapEveApprovalToDroidOutcome({ approved: false }, 'low'),
    ).toBe(ToolConfirmationOutcome.Cancel);

    expect(
      mapEveApprovalToDroidOutcome(
        {
          approved: true,
          requestedOutcome: ToolConfirmationOutcome.ProceedOnce,
        },
        'low',
      ),
    ).toBe(ToolConfirmationOutcome.ProceedOnce);

    expect(() =>
      mapEveApprovalToDroidOutcome(
        {
          approved: true,
          requestedOutcome: ToolConfirmationOutcome.ProceedAutoRunHigh,
        },
        'medium',
      ),
    ).toThrow(AutonomyCeilingError);

    expect(typeof buildDroidToolApprovalPolicy('auto')).toBe('function');
    expect(typeof buildDroidToolApprovalPolicy('always')).toBe('function');
    expect(typeof buildDroidToolApprovalPolicy('once')).toBe('function');
  });
});
