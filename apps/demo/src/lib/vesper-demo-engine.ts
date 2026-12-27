import { randomBytes, randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { ToolConfirmationOutcome } from '@factory/droid-sdk/node';
import {
  SpanStatusCode,
  type AttributeValue,
  type Attributes,
  type Context,
  type Span,
  type SpanContext,
  type SpanOptions,
  type SpanStatus,
  type TimeInput,
  type Tracer,
} from '@opentelemetry/api';
import {
  approveDroidRunCheckpoint,
  computeWorkflowStepKey,
  FileDroidCheckpointStore,
  mapEveApprovalToDroidOutcome,
  type DroidCheckpointUsage,
  type DroidWorkflowCheckpoint,
} from '@vesper/eve-extension-droid/runtime';
import {
  computeApprovalCorrelationId,
  createDroidEventMapper,
  enforceAutonomyCeiling,
  type DroidAutonomyLevel,
} from '@vesper/harness-droid';
import { formatEveStatusEnvelope } from '@vesper/swarm-status-bridge';

export type VesperScenarioId = 'bug-fix' | 'preview-self-heal';

export type VesperRunStatus = 'paused' | 'completed' | 'denied' | 'hibernated';

export interface RecordedOtelSpan {
  readonly spanId: string;
  readonly parentSpanId: string | null;
  readonly traceId: string;
  readonly name: string;
  readonly startOffsetMs: number;
  readonly durationMs: number;
  readonly status: 'ok' | 'paused' | 'error';
  readonly phase: 'initial' | 'resumed';
  readonly attributes: Record<string, string | number | boolean>;
}

export interface ThreadSteeringMessage {
  readonly id: string;
  readonly author: string;
  readonly channel: 'web' | 'slack' | 'github' | 'linear';
  readonly message: string;
  readonly createdAt: string;
}

export interface VesperPendingApproval {
  readonly correlationId: string;
  readonly toolCallId: string;
  readonly toolName: string;
  readonly actionCommand: string;
  readonly reason: string;
  readonly requestedAutonomy: DroidAutonomyLevel;
  readonly maxAutonomyCeiling: DroidAutonomyLevel;
  readonly status: 'pending' | 'approved' | 'denied';
  readonly outcome: string | null;
  readonly requestedAt: string;
  readonly resolvedAt: string | null;
  readonly decidedBy?: string | null;
}

export interface VesperRunRecord {
  readonly runId: string;
  readonly stepKey: string;
  readonly sessionId: string;
  readonly sandboxId: string;
  readonly scenario: VesperScenarioId;
  readonly title: string;
  readonly prompt: string;
  readonly status: VesperRunStatus;
  readonly eveEvent: 'turn.paused' | 'turn.completed' | 'turn.denied';
  readonly traceId: string;
  readonly model: string;
  readonly autonomy: DroidAutonomyLevel;
  readonly maxAutonomyCeiling: DroidAutonomyLevel;
  readonly resumedFromCheckpoint: boolean;
  readonly resumeCount: number;
  readonly executedSteps: ReadonlyArray<string>;
  readonly branch: string;
  readonly commitSha: string | null;
  readonly prUrl: string | null;
  readonly diff: string | null;
  readonly summary: string;
  readonly usage: DroidCheckpointUsage;
  readonly pendingApproval: VesperPendingApproval | null;
  readonly spans: ReadonlyArray<RecordedOtelSpan>;
  readonly steeringMessages: ReadonlyArray<ThreadSteeringMessage>;
  readonly statusEnvelope: string;
  readonly deploymentId?: string | null;
  readonly createdAt: string;
  readonly updatedAt: string;
}

interface PersistedRunMeta {
  readonly runId: string;
  readonly stepKey: string;
  readonly scenario: VesperScenarioId;
  readonly title: string;
  readonly prompt: string;
  readonly model: string;
  readonly autonomy: DroidAutonomyLevel;
  readonly maxAutonomyCeiling: DroidAutonomyLevel;
  readonly actionCommand: string;
  readonly approvalReason: string;
  readonly decidedBy?: string | null;
  readonly resumeCount: number;
  readonly executedSteps: ReadonlyArray<string>;
  readonly spans: ReadonlyArray<RecordedOtelSpan>;
  readonly steeringMessages: ReadonlyArray<ThreadSteeringMessage>;
  readonly deploymentId?: string | null;
  readonly createdAt: string;
}

interface PersistedMetaFile {
  readonly version: 1;
  readonly runs: Record<string, PersistedRunMeta>;
}

const SCENARIO_PRESETS: Record<
  VesperScenarioId,
  {
    readonly title: string;
    readonly defaultPrompt: string;
    readonly branch: string;
    readonly commitSha: string;
    readonly prUrl: string;
    readonly toolCallId: string;
    readonly sensitiveToolName: string;
    readonly actionCommand: string;
    readonly approvalReason: string;
    readonly preApprovalDiff: string;
    readonly finalDiff: string;
    readonly pausedSummary: string;
    readonly completedSummary: string;
    readonly deniedSummary: string;
  }
> = {
  'bug-fix': {
    title: 'Fix OAuth PKCE callback race & push verified patch',
    defaultPrompt:
      'Reproduce the OAuth PKCE state mismatch under concurrent redirects, patch src/auth/pkce.ts with unit tests, and push branch fix/pkce-race.',
    branch: 'fix/pkce-race',
    commitSha: '9f4a21c8e7b10d3c6a55f19b2e8c0147f2a8b913',
    prUrl: 'https://github.com/vesper-demo/app/pull/418',
    toolCallId: 'call_git_push_pkce',
    sensitiveToolName: 'Execute',
    actionCommand: 'git push origin fix/pkce-race',
    approvalReason:
      'Remote git push crosses the repository autonomy ceiling (medium) and requires explicit human approval.',
    preApprovalDiff: `diff --git a/src/auth/pkce.ts b/src/auth/pkce.ts
index 4b91e02..c8a2f71 100644
--- a/src/auth/pkce.ts
+++ b/src/auth/pkce.ts
@@ -42,7 +42,10 @@ export async function consumePkceVerifier(state: string, store: VerifierStore) {
-  const entry = await store.get(state);
-  await store.delete(state);
+  const entry = await store.takeAtomic(state);
   if (!entry) {
     throw new PkceReplayError(\`Missing or already consumed PKCE state: \${state}\`);
   }
+  if (entry.expiresAt <= Date.now()) {
+    throw new PkceExpiredError(\`Expired PKCE state: \${state}\`);
+  }
   return entry.verifier;
 }`,
    finalDiff: `diff --git a/src/auth/pkce.ts b/src/auth/pkce.ts
index 4b91e02..c8a2f71 100644
--- a/src/auth/pkce.ts
+++ b/src/auth/pkce.ts
@@ -42,7 +42,10 @@ export async function consumePkceVerifier(state: string, store: VerifierStore) {
-  const entry = await store.get(state);
-  await store.delete(state);
+  const entry = await store.takeAtomic(state);
   if (!entry) {
     throw new PkceReplayError(\`Missing or already consumed PKCE state: \${state}\`);
   }
+  if (entry.expiresAt <= Date.now()) {
+    throw new PkceExpiredError(\`Expired PKCE state: \${state}\`);
+  }
   return entry.verifier;
 }
diff --git a/test/auth/pkce.test.ts b/test/auth/pkce.test.ts
index 112d0ab..8fe4120 100644
--- a/test/auth/pkce.test.ts
+++ b/test/auth/pkce.test.ts
@@ -18,0 +19,9 @@ describe('consumePkceVerifier', () => {
+  it('prevents double-consume under concurrent callbacks', async () => {
+    const [first, second] = await Promise.allSettled([
+      consumePkceVerifier('st_123', store),
+      consumePkceVerifier('st_123', store),
+    ]);
+    expect(first.status).toBe('fulfilled');
+    expect(second.status).toBe('rejected');
+  });
+});`,
    pausedSummary:
      'Patched src/auth/pkce.ts with atomic takeAtomic() and verified 14/14 auth tests pass. Paused at `git push origin fix/pkce-race` awaiting human approval.',
    completedSummary:
      'Resumed Droid session from durable checkpoint without re-running earlier steps, pushed branch fix/pkce-race (9f4a21c), and opened PR #418.',
    deniedSummary:
      'Human reviewer denied `git push origin fix/pkce-race`. Mapped decision to ToolConfirmationOutcome.Cancel; patch remains preserved locally in sandbox checkpoint.',
  },
  'preview-self-heal': {
    title: 'Vercel deployment.error Preview Self-Healing',
    defaultPrompt:
      'Investigate failing Vercel preview deployment dpl_9x81a2, fix schema migration drift and TypeScript build error, verify build passes, and apply preview migration.',
    branch: 'fix/preview-self-heal-dpl',
    commitSha: 'c42d901a77f8b3e1240a65d1e99c2f01763bb402',
    prUrl: 'https://github.com/vesper-demo/app/pull/419',
    toolCallId: 'call_apply_migration_preview',
    sensitiveToolName: 'apply_migration',
    actionCommand: 'apply_migration --env=preview --migration=20261226_add_run_trace_idx.sql',
    approvalReason:
      'Database migration against the Vercel preview branch requires explicit approval before execution.',
    preApprovalDiff: `diff --git a/src/app/api/runs/route.ts b/src/app/api/runs/route.ts
index 8021a1f..3e91f04 100644
--- a/src/app/api/runs/route.ts
+++ b/src/app/api/runs/route.ts
@@ -14,3 +14,4 @@ export async function GET() {
-  const rows = await db.query.agentRuns.findMany({ orderBy: [desc(agentRuns.traceId)] });
+  const rows = await db.query.agentRuns.findMany({
+    orderBy: [desc(agentRuns.createdAt)],
+  });`,
    finalDiff: `diff --git a/src/app/api/runs/route.ts b/src/app/api/runs/route.ts
index 8021a1f..3e91f04 100644
--- a/src/app/api/runs/route.ts
+++ b/src/app/api/runs/route.ts
@@ -14,3 +14,4 @@ export async function GET() {
-  const rows = await db.query.agentRuns.findMany({ orderBy: [desc(agentRuns.traceId)] });
+  const rows = await db.query.agentRuns.findMany({
+    orderBy: [desc(agentRuns.createdAt)],
+  });
diff --git a/migrations/20261226_add_run_trace_idx.sql b/migrations/20261226_add_run_trace_idx.sql
new file mode 100644
--- /dev/null
+++ b/migrations/20261226_add_run_trace_idx.sql
@@ -0,0 +1,2 @@
+CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_agent_runs_trace_id
+  ON agent_runs (trace_id);`,
    pausedSummary:
      'Fetched Vercel deployment logs, diagnosed missing createdAt sort & trace index migration, verified `next build` passes locally. Paused at `apply_migration` awaiting approval.',
    completedSummary:
      'Resumed preview-self-heal session from durable checkpoint, applied preview migration 20261226_add_run_trace_idx.sql, pushed commit c42d901, and verified green preview build.',
    deniedSummary:
      'Reviewer denied preview `apply_migration` (ToolConfirmationOutcome.Cancel). Code fix remains staged in checkpoint without mutating preview database.',
  },
};

/**
 * Lightweight in-process OTel Tracer passed into `@vesper/harness-droid`'s
 * `DroidEventMapper` so every demo run records real `vesper.droid.turn` and
 * `vesper.droid.tool.*` spans with deterministic durations and trace IDs.
 */
class RecordingOtelTracer implements Tracer {
  readonly traceId: string;
  readonly spans: RecordedOtelSpan[] = [];
  private cursorMs: number;
  private readonly phase: 'initial' | 'resumed';
  private turnSpanId: string | null = null;

  constructor(traceId: string, phase: 'initial' | 'resumed', startOffsetMs = 0) {
    this.traceId = traceId;
    this.phase = phase;
    this.cursorMs = startOffsetMs;
  }

  startSpan(name: string, options?: SpanOptions, _context?: Context): Span {
    const spanId = randomBytes(8).toString('hex');
    const isTurn = name === 'vesper.droid.turn';
    const parentSpanId = isTurn ? null : this.turnSpanId;
    if (isTurn) {
      this.turnSpanId = spanId;
    }

    const startOffset = isTurn ? this.cursorMs : this.cursorMs;
    const attrs: Record<string, string | number | boolean> = {};
    if (options?.attributes) {
      for (const [k, v] of Object.entries(options.attributes)) {
        if (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') {
          attrs[k] = v;
        }
      }
    }

    let statusCode: SpanStatusCode = SpanStatusCode.OK;
    let ended = false;
    const spanContext: SpanContext = {
      traceId: this.traceId,
      spanId,
      traceFlags: 1,
    };

    const record: RecordedOtelSpan = {
      spanId,
      parentSpanId,
      traceId: this.traceId,
      name,
      startOffsetMs: startOffset,
      durationMs: 0,
      status: 'ok',
      phase: this.phase,
      attributes: attrs,
    };
    this.spans.push(record);

    const finalize = () => {
      if (ended) return;
      ended = true;
      const stepDuration = isTurn
        ? Math.max(180, this.cursorMs - startOffset + 45)
        : 120 + (this.spans.length * 37) % 260;
      if (!isTurn) {
        this.cursorMs += stepDuration + 25;
      }
      const mutable = record as {
        durationMs: number;
        status: 'ok' | 'paused' | 'error';
      };
      mutable.durationMs = stepDuration;
      if (statusCode === SpanStatusCode.ERROR) {
        mutable.status = 'error';
      } else if (attrs['vesper.approval.outcome'] === 'pending') {
        mutable.status = 'paused';
      } else {
        mutable.status = 'ok';
      }
    };

    const span: Span = {
      spanContext: () => spanContext,
      setAttribute(key: string, value: AttributeValue) {
        if (
          typeof value === 'string' ||
          typeof value === 'number' ||
          typeof value === 'boolean'
        ) {
          attrs[key] = value;
        }
        return span;
      },
      setAttributes(attributes: Attributes) {
        for (const [k, v] of Object.entries(attributes)) {
          if (v !== undefined) {
            span.setAttribute(k, v);
          }
        }
        return span;
      },
      addEvent() {
        return span;
      },
      addLink() {
        return span;
      },
      addLinks() {
        return span;
      },
      setStatus(status: SpanStatus) {
        statusCode = status.code;
        return span;
      },
      updateName() {
        return span;
      },
      end(_endTime?: TimeInput) {
        finalize();
      },
      isRecording: () => !ended,
      recordException() {
        statusCode = SpanStatusCode.ERROR;
      },
    };

    return span;
  }

  startActiveSpan<F extends (span: Span) => unknown>(
    name: string,
    fnOrOptions: F | SpanOptions,
    ctxOrFn?: Context | F,
    maybeFn?: F,
  ): ReturnType<F> {
    const fn =
      typeof fnOrOptions === 'function'
        ? fnOrOptions
        : typeof ctxOrFn === 'function'
          ? ctxOrFn
          : maybeFn!;
    const options = typeof fnOrOptions === 'function' ? undefined : fnOrOptions;
    const span = this.startSpan(name, options);
    return fn(span) as ReturnType<F>;
  }
}

export function getDemoStateDir(overrideDir?: string): string {
  if (overrideDir) {
    return resolve(overrideDir);
  }
  const envDir = process.env.VESPER_DEMO_STATE_DIR?.trim();
  if (envDir) {
    return resolve(envDir);
  }
  if (process.env.VERCEL === '1' || process.env.AWS_LAMBDA_FUNCTION_NAME) {
    return join(tmpdir(), 'vesper-demo-state');
  }
  return resolve(process.cwd(), '.vesper-demo-state');
}

export function createDemoCheckpointStore(stateDir?: string): FileDroidCheckpointStore {
  return new FileDroidCheckpointStore(resolve(getDemoStateDir(stateDir), 'checkpoints.json'));
}

function getMetaFilePath(stateDir?: string): string {
  return resolve(getDemoStateDir(stateDir), 'runs-meta.json');
}

async function readMetaFile(stateDir?: string): Promise<PersistedMetaFile> {
  const path = getMetaFilePath(stateDir);
  try {
    const raw = await readFile(path, 'utf8');
    const parsed = JSON.parse(raw) as Partial<PersistedMetaFile>;
    if (parsed && typeof parsed === 'object' && parsed.runs && typeof parsed.runs === 'object') {
      return { version: 1, runs: { ...parsed.runs } };
    }
    return { version: 1, runs: {} };
  } catch (error) {
    if ((error as NodeJS.ErrnoException)?.code === 'ENOENT') {
      return { version: 1, runs: {} };
    }
    throw error;
  }
}

async function writeMetaFile(data: PersistedMetaFile, stateDir?: string): Promise<void> {
  const path = getMetaFilePath(stateDir);
  await mkdir(dirname(path), { recursive: true });
  const tmpPath = `${path}.${randomUUID()}.tmp`;
  await writeFile(tmpPath, JSON.stringify(data, null, 2), 'utf8');
  await rename(tmpPath, path);
}

function buildRunRecord(
  checkpoint: DroidWorkflowCheckpoint,
  meta: PersistedRunMeta,
): VesperRunRecord {
  const preset = SCENARIO_PRESETS[meta.scenario];
  let status: VesperRunStatus = 'paused';
  let eveEvent: VesperRunRecord['eveEvent'] = 'turn.paused';
  let bridgeStatus: 'paused' | 'completed' | 'failed' = 'paused';

  if (checkpoint.status === 'completed') {
    status = 'completed';
    eveEvent = 'turn.completed';
    bridgeStatus = 'completed';
  } else if (checkpoint.pendingApproval?.status === 'denied' || checkpoint.status === 'failed') {
    status = 'denied';
    eveEvent = 'turn.denied';
    bridgeStatus = 'failed';
  } else if (checkpoint.status === 'hibernated') {
    status = 'hibernated';
    eveEvent = 'turn.paused';
    bridgeStatus = 'paused';
  }

  const traceId = checkpoint.traceId ?? `vesper-${checkpoint.sessionId}`;
  const pendingApproval: VesperPendingApproval | null = checkpoint.pendingApproval
    ? {
        correlationId: checkpoint.pendingApproval.correlationId,
        toolCallId: checkpoint.pendingApproval.toolCallId,
        toolName: checkpoint.pendingApproval.toolName,
        actionCommand: meta.actionCommand,
        reason: checkpoint.pendingApproval.reason ?? meta.approvalReason,
        requestedAutonomy: meta.autonomy,
        maxAutonomyCeiling: meta.maxAutonomyCeiling,
        status: checkpoint.pendingApproval.status,
        outcome: checkpoint.pendingApproval.outcome ?? null,
        requestedAt: checkpoint.pendingApproval.requestedAt,
        resolvedAt: checkpoint.pendingApproval.resolvedAt ?? null,
        decidedBy: meta.decidedBy ?? null,
      }
    : null;

  const summary =
    checkpoint.summary ??
    (status === 'completed'
      ? preset.completedSummary
      : status === 'denied'
        ? preset.deniedSummary
        : preset.pausedSummary);

  const statusEnvelope = formatEveStatusEnvelope({
    sessionId: checkpoint.sessionId,
    runId: checkpoint.runId,
    traceId,
    status: bridgeStatus,
    summary,
    branch: checkpoint.branch ?? preset.branch,
    ...(checkpoint.commitSha ? { commitSha: checkpoint.commitSha } : {}),
    ...(checkpoint.prUrl ? { prUrl: checkpoint.prUrl } : {}),
    traceUrl: `https://vercel.com/agent-runs/traces/${traceId}`,
    ...(bridgeStatus === 'paused' && pendingApproval
      ? {
          pendingApproval: {
            correlationId: pendingApproval.correlationId,
            toolName: `${pendingApproval.toolName} (${pendingApproval.actionCommand})`,
            reason: pendingApproval.reason,
          },
        }
      : {}),
  });

  return {
    runId: checkpoint.runId,
    stepKey: checkpoint.stepKey,
    sessionId: checkpoint.sessionId,
    sandboxId: checkpoint.sandboxId ?? 'sbx_vercel_droid_01',
    scenario: meta.scenario,
    title: meta.title,
    prompt: meta.prompt,
    status,
    eveEvent,
    traceId,
    model: meta.model,
    autonomy: meta.autonomy,
    maxAutonomyCeiling: meta.maxAutonomyCeiling,
    resumedFromCheckpoint: meta.resumeCount > 0,
    resumeCount: meta.resumeCount,
    executedSteps: meta.executedSteps,
    branch: checkpoint.branch ?? preset.branch,
    commitSha: checkpoint.commitSha,
    prUrl: checkpoint.prUrl ?? null,
    diff: checkpoint.diff ?? null,
    summary,
    usage: checkpoint.usage ?? { inputTokens: 0, outputTokens: 0, totalTokens: 0 },
    pendingApproval,
    spans: meta.spans,
    steeringMessages: meta.steeringMessages,
    statusEnvelope,
    deploymentId: meta.deploymentId ?? null,
    createdAt: meta.createdAt,
    updatedAt: checkpoint.updatedAt,
  };
}

export async function startDurableDemoRun(params: {
  readonly scenario?: VesperScenarioId;
  readonly prompt?: string;
  readonly autonomy?: DroidAutonomyLevel;
  readonly deploymentId?: string;
  readonly stateDir?: string;
}): Promise<VesperRunRecord> {
  const scenario: VesperScenarioId = params.scenario ?? 'bug-fix';
  const preset = SCENARIO_PRESETS[scenario];
  const maxAutonomyCeiling: DroidAutonomyLevel = 'medium';
  const effectiveAutonomy = enforceAutonomyCeiling(
    params.autonomy ?? 'low',
    maxAutonomyCeiling,
  );
  const model = process.env.VESPER_MODEL ?? 'anthropic/claude-sonnet-4.6';
  const prompt = params.prompt?.trim() || preset.defaultPrompt;

  const shortId = randomBytes(4).toString('hex');
  const runId = `eve_run_${shortId}`;
  const sessionId = `droid_sess_${shortId}`;
  const sandboxId = `sbx_vercel_${shortId}`;
  const traceId = randomBytes(16).toString('hex');
  const stepKey = computeWorkflowStepKey({
    sessionId,
    callId: runId,
    task: prompt,
  });
  const now = new Date().toISOString();

  // Emit real OTel-shaped spans via @vesper/harness-droid's DroidEventMapper.
  const tracer = new RecordingOtelTracer(traceId, 'initial', 0);
  const mapper = createDroidEventMapper({
    sessionId,
    model,
    autonomy: effectiveAutonomy,
    emitOtelSpans: true,
    tracer,
  });

  const executedSteps: string[] = [];

  if (scenario === 'preview-self-heal') {
    mapper.mapEvent({
      type: 'tool_use',
      toolUseId: 'call_fetch_vercel_logs',
      toolName: 'FetchVercelLogs',
      toolInput: { deploymentId: params.deploymentId ?? 'dpl_9x81a2' },
    });
    mapper.mapEvent({
      type: 'tool_result',
      toolUseId: 'call_fetch_vercel_logs',
      toolName: 'FetchVercelLogs',
      content: 'Found TypeScript & index drift in src/app/api/runs/route.ts',
      isError: false,
    });
    executedSteps.push('fetch_vercel_logs');
  } else {
    mapper.mapEvent({
      type: 'tool_use',
      toolUseId: 'call_read_pkce',
      toolName: 'Read',
      toolInput: { path: 'src/auth/pkce.ts' },
    });
    mapper.mapEvent({
      type: 'tool_result',
      toolUseId: 'call_read_pkce',
      toolName: 'Read',
      content: 'Read 118 lines from src/auth/pkce.ts',
      isError: false,
    });
    executedSteps.push('read_source');
  }

  mapper.mapEvent({
    type: 'tool_use',
    toolUseId: 'call_edit_patch',
    toolName: 'Edit',
    toolInput: {
      path: scenario === 'preview-self-heal' ? 'src/app/api/runs/route.ts' : 'src/auth/pkce.ts',
    },
  });
  mapper.mapEvent({
    type: 'tool_result',
    toolUseId: 'call_edit_patch',
    toolName: 'Edit',
    content: 'Applied minimal root-cause fix',
    isError: false,
  });
  executedSteps.push('apply_code_patch');

  mapper.mapEvent({
    type: 'tool_use',
    toolUseId: 'call_verify_tests',
    toolName: 'Execute',
    toolInput: {
      command: scenario === 'preview-self-heal' ? 'npm run build' : 'npm test -- test/auth/pkce.test.ts',
    },
  });
  mapper.mapEvent({
    type: 'tool_result',
    toolUseId: 'call_verify_tests',
    toolName: 'Execute',
    content: 'PASS — verified clean',
    isError: false,
  });
  executedSteps.push('verify_local_checks');

  // Sensitive action pauses with turn.paused and records pending approval outcome on the span.
  mapper.mapEvent({
    type: 'tool_use',
    toolUseId: preset.toolCallId,
    toolName: preset.sensitiveToolName,
    toolInput: { command: preset.actionCommand },
  });
  mapper.recordApprovalOutcome(preset.toolCallId, 'pending');
  mapper.mapEvent({
    type: 'completion',
    text: preset.pausedSummary,
    tokenUsage: {
      inputTokens: scenario === 'preview-self-heal' ? 4280 : 3410,
      outputTokens: scenario === 'preview-self-heal' ? 1190 : 940,
      cacheCreationTokens: 0,
      cacheReadTokens: 0,
      thinkingTokens: 320,
    },
  });
  mapper.finish();

  const correlationId = computeApprovalCorrelationId({
    sessionId,
    toolCallId: preset.toolCallId,
    toolName: preset.sensitiveToolName,
  });

  const usageObj = mapper.getUsage();
  const usage: DroidCheckpointUsage = {
    inputTokens: usageObj.inputTokens.total ?? 3410,
    outputTokens: usageObj.outputTokens.total ?? 940,
    totalTokens: (usageObj.inputTokens.total ?? 3410) + (usageObj.outputTokens.total ?? 940),
  };

  const checkpointStore = createDemoCheckpointStore(params.stateDir);
  const checkpoint = await checkpointStore.set({
    stepKey,
    runId,
    sessionId,
    sandboxId,
    commitSha: null,
    diff: preset.preApprovalDiff,
    branch: preset.branch,
    prUrl: null,
    pendingApproval: {
      correlationId,
      toolCallId: preset.toolCallId,
      toolName: preset.sensitiveToolName,
      input: { command: preset.actionCommand },
      status: 'pending',
      outcome: null,
      reason: preset.approvalReason,
      requestedAt: now,
      resolvedAt: null,
    },
    status: 'paused_approval',
    traceId: mapper.getTraceId(),
    usage,
    sideEffectKeys: executedSteps,
    summary: preset.pausedSummary,
    error: null,
    updatedAt: now,
  });

  const meta: PersistedRunMeta = {
    runId,
    stepKey,
    scenario,
    title: params.deploymentId
      ? `${preset.title} (${params.deploymentId})`
      : preset.title,
    prompt,
    model,
    autonomy: effectiveAutonomy,
    maxAutonomyCeiling,
    actionCommand: preset.actionCommand,
    approvalReason: preset.approvalReason,
    decidedBy: null,
    resumeCount: 0,
    executedSteps,
    spans: tracer.spans,
    steeringMessages: [],
    deploymentId: params.deploymentId ?? (scenario === 'preview-self-heal' ? 'dpl_9x81a2' : null),
    createdAt: now,
  };

  const metaFile = await readMetaFile(params.stateDir);
  metaFile.runs[runId] = meta;
  await writeMetaFile(metaFile, params.stateDir);

  return buildRunRecord(checkpoint, meta);
}

export async function listDurableDemoRuns(
  stateDir?: string,
): Promise<ReadonlyArray<VesperRunRecord>> {
  const checkpointStore = createDemoCheckpointStore(stateDir);
  const [checkpoints, metaFile] = await Promise.all([
    checkpointStore.list(),
    readMetaFile(stateDir),
  ]);

  const records: VesperRunRecord[] = [];
  for (const cp of checkpoints) {
    const meta = metaFile.runs[cp.runId];
    if (!meta) continue;
    records.push(buildRunRecord(cp, meta));
  }

  return records.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

export async function getDurableDemoRun(
  runId: string,
  stateDir?: string,
): Promise<VesperRunRecord | undefined> {
  const checkpointStore = createDemoCheckpointStore(stateDir);
  const [checkpoints, metaFile] = await Promise.all([
    checkpointStore.list(),
    readMetaFile(stateDir),
  ]);
  const meta = metaFile.runs[runId];
  if (!meta) return undefined;
  const cp = checkpoints.find((c) => c.runId === runId || c.stepKey === meta.stepKey);
  if (!cp) return undefined;
  return buildRunRecord(cp, meta);
}

export async function approveDurableDemoRun(params: {
  readonly runId: string;
  readonly decision: 'allow' | 'deny';
  readonly actor?: string;
  readonly reason?: string;
  readonly stateDir?: string;
}): Promise<VesperRunRecord> {
  const checkpointStore = createDemoCheckpointStore(params.stateDir);
  const metaFile = await readMetaFile(params.stateDir);
  const meta = metaFile.runs[params.runId];
  if (!meta) {
    throw new Error(`Run "${params.runId}" not found.`);
  }

  const existing = await checkpointStore.get(meta.stepKey);
  if (!existing) {
    throw new Error(`Checkpoint for run "${params.runId}" not found.`);
  }

  // Idempotent guard: already finalized runs return existing state without re-running steps.
  if (existing.status === 'completed' || existing.status === 'failed') {
    return buildRunRecord(existing, meta);
  }

  const approved = params.decision === 'allow';
  const requestedOutcome = approved
    ? ToolConfirmationOutcome.ProceedOnce
    : ToolConfirmationOutcome.Cancel;

  // Validate outcome against ceiling via @vesper/eve-extension-droid
  const mappedOutcome = mapEveApprovalToDroidOutcome(
    { approved, requestedOutcome },
    meta.maxAutonomyCeiling,
  );

  const now = new Date().toISOString();
  await approveDroidRunCheckpoint({
    checkpointStore,
    stepKey: meta.stepKey,
    approved,
    requestedOutcome: mappedOutcome,
    reason:
      params.reason?.trim() ||
      (approved
        ? `Approved once by ${params.actor ?? 'reviewer'}`
        : `Denied by ${params.actor ?? 'reviewer'}`),
    maxAutonomyCeiling: meta.maxAutonomyCeiling,
    now: () => now,
  });

  const preset = SCENARIO_PRESETS[meta.scenario];
  const traceId = existing.traceId ?? randomBytes(16).toString('hex');
  const lastOffset =
    meta.spans.reduce((max, s) => Math.max(max, s.startOffsetMs + s.durationMs), 0) + 60;

  // Resume session via DroidEventMapper emitting ONLY post-approval spans (no duplicate earlier steps).
  const resumeTracer = new RecordingOtelTracer(traceId, 'resumed', lastOffset);
  const resumeMapper = createDroidEventMapper({
    sessionId: existing.sessionId,
    model: meta.model,
    autonomy: meta.autonomy,
    emitOtelSpans: true,
    tracer: resumeTracer,
  });

  const executedSteps = [...meta.executedSteps];
  let nextSummary: string;

  if (approved) {
    const resumeStepId =
      meta.scenario === 'preview-self-heal'
        ? 'apply_preview_migration'
        : 'push_verified_branch';
    if (!executedSteps.includes(resumeStepId)) {
      executedSteps.push(resumeStepId);
    }

    resumeMapper.mapEvent({
      type: 'tool_use',
      toolUseId: `${preset.toolCallId}_resumed`,
      toolName: preset.sensitiveToolName,
      toolInput: {
        command: meta.actionCommand,
        resumedSessionId: existing.sessionId,
        outcome: mappedOutcome,
      },
    });
    resumeMapper.recordApprovalOutcome(`${preset.toolCallId}_resumed`, mappedOutcome);
    resumeMapper.mapEvent({
      type: 'tool_result',
      toolUseId: `${preset.toolCallId}_resumed`,
      toolName: preset.sensitiveToolName,
      content:
        meta.scenario === 'preview-self-heal'
          ? 'Applied migration 20261226_add_run_trace_idx.sql and verified preview build GREEN.'
          : `Pushed branch ${preset.branch} (${preset.commitSha.slice(0, 7)}) -> ${preset.prUrl}`,
      isError: false,
    });
    const steeringNote =
      meta.steeringMessages.length > 0
        ? ` Incorporated ${meta.steeringMessages.length} multiplayer steering note(s): "${meta.steeringMessages[meta.steeringMessages.length - 1]?.message}".`
        : '';
    nextSummary = `${preset.completedSummary}${steeringNote}`;
    resumeMapper.mapEvent({
      type: 'completion',
      text: nextSummary,
      tokenUsage: {
        inputTokens: 890,
        outputTokens: 340,
        cacheCreationTokens: 0,
        cacheReadTokens: 0,
        thinkingTokens: 90,
      },
    });
  } else {
    resumeMapper.mapEvent({
      type: 'tool_use',
      toolUseId: `${preset.toolCallId}_cancelled`,
      toolName: preset.sensitiveToolName,
      toolInput: {
        command: meta.actionCommand,
        outcome: ToolConfirmationOutcome.Cancel,
      },
    });
    resumeMapper.recordApprovalOutcome(
      `${preset.toolCallId}_cancelled`,
      ToolConfirmationOutcome.Cancel,
    );
    resumeMapper.mapEvent({
      type: 'tool_result',
      toolUseId: `${preset.toolCallId}_cancelled`,
      toolName: preset.sensitiveToolName,
      content: 'Action cancelled by human approval policy.',
      isError: true,
    });
    nextSummary = preset.deniedSummary;
  }

  resumeMapper.finish();

  const addedUsage = resumeMapper.getUsage();
  const prevUsage = existing.usage ?? { inputTokens: 0, outputTokens: 0, totalTokens: 0 };
  const mergedInput = prevUsage.inputTokens + (addedUsage.inputTokens.total ?? 0);
  const mergedOutput = prevUsage.outputTokens + (addedUsage.outputTokens.total ?? 0);

  const updatedCheckpoint = await checkpointStore.update(meta.stepKey, (current) => {
    const base = current ?? existing;
    return {
      ...base,
      status: approved ? 'completed' : 'failed',
      commitSha: approved ? preset.commitSha : null,
      diff: approved ? preset.finalDiff : base.diff ?? preset.preApprovalDiff,
      prUrl: approved ? preset.prUrl : null,
      usage: {
        inputTokens: mergedInput,
        outputTokens: mergedOutput,
        totalTokens: mergedInput + mergedOutput,
      },
      sideEffectKeys: executedSteps,
      summary: nextSummary,
      error: approved ? null : 'Action denied by human reviewer (ToolConfirmationOutcome.Cancel)',
      updatedAt: now,
    };
  });

  const updatedMeta: PersistedRunMeta = {
    ...meta,
    decidedBy: params.actor ?? 'reviewer',
    resumeCount: meta.resumeCount + 1,
    executedSteps,
    spans: [...meta.spans, ...resumeTracer.spans],
  };
  metaFile.runs[params.runId] = updatedMeta;
  await writeMetaFile(metaFile, params.stateDir);

  return buildRunRecord(updatedCheckpoint, updatedMeta);
}

export async function steerDurableDemoRun(params: {
  readonly runId: string;
  readonly message: string;
  readonly author?: string;
  readonly channel?: ThreadSteeringMessage['channel'];
  readonly stateDir?: string;
}): Promise<VesperRunRecord> {
  const trimmed = params.message.trim();
  if (!trimmed) {
    throw new Error('Steering message must be non-empty.');
  }

  const checkpointStore = createDemoCheckpointStore(params.stateDir);
  const metaFile = await readMetaFile(params.stateDir);
  const meta = metaFile.runs[params.runId];
  if (!meta) {
    throw new Error(`Run "${params.runId}" not found.`);
  }
  const existing = await checkpointStore.get(meta.stepKey);
  if (!existing) {
    throw new Error(`Checkpoint for run "${params.runId}" not found.`);
  }

  const now = new Date().toISOString();
  const note: ThreadSteeringMessage = {
    id: `steer_${randomBytes(4).toString('hex')}`,
    author: params.author?.trim() || 'engineer@company.com',
    channel: params.channel ?? 'web',
    message: trimmed,
    createdAt: now,
  };

  const updatedMeta: PersistedRunMeta = {
    ...meta,
    steeringMessages: [...meta.steeringMessages, note],
  };
  metaFile.runs[params.runId] = updatedMeta;
  await writeMetaFile(metaFile, params.stateDir);

  const updatedCheckpoint = await checkpointStore.update(meta.stepKey, (current) => ({
    ...(current ?? existing),
    updatedAt: now,
  }));

  return buildRunRecord(updatedCheckpoint, updatedMeta);
}
