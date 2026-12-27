import type {
  RecordedOtelSpan,
  ThreadSteeringMessage,
  VesperPendingApproval,
  VesperRunRecord,
  VesperScenarioId,
} from './vesper-demo-engine';

export interface SimulatedScenarioPreset {
  readonly scenario: VesperScenarioId;
  readonly repo: string;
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

export const SIMULATOR_SCENARIO_PRESETS: Record<VesperScenarioId, SimulatedScenarioPreset> = {
  'bug-fix': {
    scenario: 'bug-fix',
    repo: 'acme/auth-service',
    title: 'Fix OAuth PKCE callback race & push verified patch',
    defaultPrompt:
      'Reproduce the OAuth PKCE state mismatch under concurrent redirects in acme/auth-service, patch src/auth/pkce.ts with unit tests, and push branch fix/pkce-race.',
    branch: 'fix/pkce-race',
    commitSha: '9f4a21c8e7b10d3c6a55f19b2e8c0147f2a8b913',
    prUrl: 'https://github.com/acme/auth-service/pull/418',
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
      'Patched src/auth/pkce.ts in acme/auth-service with atomic takeAtomic() and verified 14/14 auth tests pass. Paused at `git push origin fix/pkce-race` awaiting human approval.',
    completedSummary:
      'Resumed Droid session from checkpoint without re-running earlier steps, pushed branch fix/pkce-race (9f4a21c), and opened simulated PR #418.',
    deniedSummary:
      'Reviewer denied `git push origin fix/pkce-race`. Mapped decision to ToolConfirmationOutcome.Cancel; local patch remains preserved in the checkpoint.',
  },
  'preview-self-heal': {
    scenario: 'preview-self-heal',
    repo: 'acme/vesper-web',
    title: 'Vercel deployment.error Preview Self-Healing',
    defaultPrompt:
      'Investigate failing Vercel preview deployment dpl_9x81a2 in acme/vesper-web, fix schema migration drift and TypeScript build error, verify build passes, and apply preview migration.',
    branch: 'fix/preview-self-heal-dpl',
    commitSha: 'c42d901a77f8b3e1240a65d1e99c2f01763bb402',
    prUrl: 'https://github.com/acme/vesper-web/pull/419',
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
      'Fetched Vercel deployment logs for acme/vesper-web, diagnosed missing createdAt sort & trace index migration, verified `next build` passes locally. Paused at `apply_migration` awaiting approval.',
    completedSummary:
      'Resumed preview-self-heal session from checkpoint, applied preview migration 20261226_add_run_trace_idx.sql, pushed commit c42d901, and verified green preview build.',
    deniedSummary:
      'Reviewer denied preview `apply_migration` (ToolConfirmationOutcome.Cancel). Code fix remains staged in checkpoint without mutating preview database.',
  },
};

function randomHex(byteCount: number): string {
  const bytes = new Uint8Array(byteCount);
  if (typeof globalThis.crypto !== 'undefined' && typeof globalThis.crypto.getRandomValues === 'function') {
    globalThis.crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < byteCount; i += 1) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

function formatSimulatedEnvelope(params: {
  readonly runId: string;
  readonly traceId: string;
  readonly status: 'paused' | 'completed' | 'failed';
  readonly summary: string;
  readonly branch: string;
  readonly commitSha?: string | null;
  readonly prUrl?: string | null;
  readonly pendingApproval?: VesperPendingApproval | null;
}): string {
  const lines = [
    `[external=eve runId=${params.runId} trace=${params.traceId} status=${params.status}]`,
    params.summary,
    `git: branch=${params.branch}${params.commitSha ? ` commit=${params.commitSha.slice(0, 7)}` : ''}`,
    `traceUrl: https://vercel.com/agent-runs/traces/${params.traceId}`,
  ];
  if (params.prUrl) {
    lines.push(`prUrl: ${params.prUrl}`);
  }
  if (params.status === 'paused' && params.pendingApproval) {
    lines.push(
      `approval_pending: tool=${params.pendingApproval.toolName} (${params.pendingApproval.actionCommand}) correlation=${params.pendingApproval.correlationId}`,
    );
  }
  return lines.join('\n');
}

function buildInitialSpans(params: {
  readonly scenario: VesperScenarioId;
  readonly traceId: string;
  readonly sessionId: string;
  readonly autonomy: 'off' | 'low' | 'medium' | 'high';
  readonly model: string;
  readonly deploymentId: string | null;
  readonly preset: SimulatedScenarioPreset;
}): ReadonlyArray<RecordedOtelSpan> {
  const turnSpanId = `sp_${params.traceId.slice(0, 12)}_0`;
  const firstStepSpan: RecordedOtelSpan =
    params.scenario === 'preview-self-heal'
      ? {
          spanId: `sp_${params.traceId.slice(0, 12)}_1`,
          parentSpanId: turnSpanId,
          traceId: params.traceId,
          name: 'vesper.droid.tool.FetchVercelLogs',
          startOffsetMs: 25,
          durationMs: 184,
          status: 'ok',
          phase: 'initial',
          attributes: {
            'droid.session_id': params.sessionId,
            'vesper.tool.name': 'FetchVercelLogs',
            'vercel.deployment.id': params.deploymentId ?? 'dpl_9x81a2',
          },
        }
      : {
          spanId: `sp_${params.traceId.slice(0, 12)}_1`,
          parentSpanId: turnSpanId,
          traceId: params.traceId,
          name: 'vesper.droid.tool.Read',
          startOffsetMs: 25,
          durationMs: 142,
          status: 'ok',
          phase: 'initial',
          attributes: {
            'droid.session_id': params.sessionId,
            'vesper.tool.name': 'Read',
            'vesper.repo': params.preset.repo,
          },
        };

  return [
    {
      spanId: turnSpanId,
      parentSpanId: null,
      traceId: params.traceId,
      name: 'vesper.droid.turn',
      startOffsetMs: 0,
      durationMs: 740,
      status: 'ok',
      phase: 'initial',
      attributes: {
        'droid.session_id': params.sessionId,
        'droid.model': params.model,
        'droid.autonomy': params.autonomy,
        'vesper.repo': params.preset.repo,
        'vesper.simulator': true,
      },
    },
    firstStepSpan,
    {
      spanId: `sp_${params.traceId.slice(0, 12)}_2`,
      parentSpanId: turnSpanId,
      traceId: params.traceId,
      name: 'vesper.droid.tool.Edit',
      startOffsetMs: 225,
      durationMs: 196,
      status: 'ok',
      phase: 'initial',
      attributes: {
        'droid.session_id': params.sessionId,
        'vesper.tool.name': 'Edit',
        'vesper.repo': params.preset.repo,
      },
    },
    {
      spanId: `sp_${params.traceId.slice(0, 12)}_3`,
      parentSpanId: turnSpanId,
      traceId: params.traceId,
      name: 'vesper.droid.tool.Execute',
      startOffsetMs: 440,
      durationMs: 218,
      status: 'ok',
      phase: 'initial',
      attributes: {
        'droid.session_id': params.sessionId,
        'vesper.tool.name': 'Execute',
        'vesper.check': 'unit-tests',
      },
    },
    {
      spanId: `sp_${params.traceId.slice(0, 12)}_4`,
      parentSpanId: turnSpanId,
      traceId: params.traceId,
      name: `vesper.droid.tool.${params.preset.sensitiveToolName}`,
      startOffsetMs: 675,
      durationMs: 65,
      status: 'paused',
      phase: 'initial',
      attributes: {
        'droid.session_id': params.sessionId,
        'vesper.tool.name': params.preset.sensitiveToolName,
        'vesper.approval.outcome': 'pending',
      },
    },
  ];
}

export function createSimulatedRun(params: {
  readonly scenario?: VesperScenarioId;
  readonly prompt?: string;
  readonly autonomy?: 'off' | 'low' | 'medium';
  readonly deploymentId?: string;
  readonly seedId?: string;
  readonly timestamp?: string;
}): VesperRunRecord {
  const scenario: VesperScenarioId = params.scenario ?? 'bug-fix';
  const preset = SIMULATOR_SCENARIO_PRESETS[scenario];
  const shortId = params.seedId ?? randomHex(4);
  const runId = `eve_run_${shortId}`;
  const sessionId = `droid_sess_${shortId}`;
  const sandboxId = `sbx_sim_${shortId}`;
  const traceId = params.seedId
    ? `${params.seedId}a9b8c7d6e5f40123456789abcdef`.slice(0, 32)
    : randomHex(16);
  const stepKey = `step_sim_${shortId}`;
  const now = params.timestamp ?? new Date().toISOString();
  const autonomy = params.autonomy ?? 'low';
  const maxAutonomyCeiling = 'medium' as const;
  const model = 'anthropic/claude-sonnet-4.6';
  const prompt = params.prompt?.trim() || preset.defaultPrompt;
  const deploymentId =
    params.deploymentId ?? (scenario === 'preview-self-heal' ? 'dpl_9x81a2' : null);

  const pendingApproval: VesperPendingApproval = {
    correlationId: `apr_${shortId}`,
    toolCallId: preset.toolCallId,
    toolName: preset.sensitiveToolName,
    actionCommand: preset.actionCommand,
    reason: preset.approvalReason,
    requestedAutonomy: autonomy,
    maxAutonomyCeiling,
    status: 'pending',
    outcome: null,
    requestedAt: now,
    resolvedAt: null,
    decidedBy: null,
  };

  const executedSteps =
    scenario === 'preview-self-heal'
      ? ['fetch_vercel_logs', 'apply_code_patch', 'verify_local_checks']
      : ['read_source', 'apply_code_patch', 'verify_local_checks'];

  const usage =
    scenario === 'preview-self-heal'
      ? { inputTokens: 4280, outputTokens: 1190, totalTokens: 5470 }
      : { inputTokens: 3410, outputTokens: 940, totalTokens: 4350 };

  return {
    runId,
    stepKey,
    sessionId,
    sandboxId,
    scenario,
    title: `${preset.repo} · ${preset.title}`,
    prompt,
    status: 'paused',
    eveEvent: 'turn.paused',
    traceId,
    model,
    autonomy,
    maxAutonomyCeiling,
    resumedFromCheckpoint: false,
    resumeCount: 0,
    executedSteps,
    branch: preset.branch,
    commitSha: null,
    prUrl: null,
    diff: preset.preApprovalDiff,
    summary: preset.pausedSummary,
    usage,
    pendingApproval,
    spans: buildInitialSpans({
      scenario,
      traceId,
      sessionId,
      autonomy,
      model,
      deploymentId,
      preset,
    }),
    steeringMessages: [],
    statusEnvelope: formatSimulatedEnvelope({
      runId,
      traceId,
      status: 'paused',
      summary: preset.pausedSummary,
      branch: preset.branch,
      pendingApproval,
    }),
    deploymentId,
    createdAt: now,
    updatedAt: now,
  };
}

export function createSeededSimulatorRuns(): ReadonlyArray<VesperRunRecord> {
  return [
    createSimulatedRun({
      scenario: 'bug-fix',
      seedId: 'sim_pkce',
      timestamp: '2026-12-26T23:45:00.000Z',
    }),
    createSimulatedRun({
      scenario: 'preview-self-heal',
      seedId: 'sim_heal',
      timestamp: '2026-12-26T23:40:00.000Z',
    }),
  ];
}

export function approveSimulatedRun(
  run: VesperRunRecord,
  params: {
    readonly decision: 'allow' | 'deny';
    readonly actor?: string;
    readonly reason?: string;
  },
): VesperRunRecord {
  const preset = SIMULATOR_SCENARIO_PRESETS[run.scenario];
  const now = new Date().toISOString();
  const actor = params.actor?.trim() || 'staff-engineer@company.com';
  const approved = params.decision === 'allow';
  const outcome = approved ? 'proceed_once' : 'cancel';

  const resolvedApproval: VesperPendingApproval | null = run.pendingApproval
    ? {
        ...run.pendingApproval,
        status: approved ? 'approved' : 'denied',
        outcome,
        reason: params.reason ?? run.pendingApproval.reason,
        resolvedAt: now,
        decidedBy: actor,
      }
    : null;

  const baseOffset = Math.max(
    760,
    ...run.spans.map((s) => s.startOffsetMs + s.durationMs + 40),
  );
  const resumedTurnId = `sp_${run.traceId.slice(0, 12)}_r${run.resumeCount + 1}`;
  const resumedSpans: ReadonlyArray<RecordedOtelSpan> = [
    {
      spanId: resumedTurnId,
      parentSpanId: null,
      traceId: run.traceId,
      name: 'vesper.droid.turn',
      startOffsetMs: baseOffset,
      durationMs: approved ? 290 : 120,
      status: approved ? 'ok' : 'error',
      phase: 'resumed',
      attributes: {
        'droid.session_id': run.sessionId,
        'droid.resumed': true,
        'vesper.approval.outcome': outcome,
        'vesper.approval.actor': actor,
      },
    },
    {
      spanId: `${resumedTurnId}_tool`,
      parentSpanId: resumedTurnId,
      traceId: run.traceId,
      name: `vesper.droid.tool.${preset.sensitiveToolName}`,
      startOffsetMs: baseOffset + 25,
      durationMs: approved ? 235 : 75,
      status: approved ? 'ok' : 'error',
      phase: 'resumed',
      attributes: {
        'droid.session_id': run.sessionId,
        'vesper.tool.name': preset.sensitiveToolName,
        'vesper.approval.outcome': outcome,
        'vesper.approval.actor': actor,
      },
    },
  ];

  const finalStep =
    run.scenario === 'preview-self-heal'
      ? 'apply_preview_migration'
      : 'push_verified_branch';
  const executedSteps = approved
    ? Array.from(new Set([...run.executedSteps, finalStep]))
    : run.executedSteps;

  const status = approved ? 'completed' : 'denied';
  const eveEvent = approved ? 'turn.completed' : 'turn.denied';
  const summary = approved ? preset.completedSummary : preset.deniedSummary;
  const commitSha = approved ? preset.commitSha : run.commitSha;
  const prUrl = approved ? preset.prUrl : null;
  const diff = approved ? preset.finalDiff : run.diff;
  const usage = approved
    ? {
        inputTokens: run.usage.inputTokens + 620,
        outputTokens: run.usage.outputTokens + 240,
        totalTokens: run.usage.totalTokens + 860,
      }
    : run.usage;

  return {
    ...run,
    status,
    eveEvent,
    resumedFromCheckpoint: true,
    resumeCount: run.resumeCount + 1,
    executedSteps,
    commitSha,
    prUrl,
    diff,
    summary,
    usage,
    pendingApproval: resolvedApproval,
    spans: [...run.spans, ...resumedSpans],
    statusEnvelope: formatSimulatedEnvelope({
      runId: run.runId,
      traceId: run.traceId,
      status: approved ? 'completed' : 'failed',
      summary,
      branch: run.branch,
      commitSha,
      prUrl,
    }),
    updatedAt: now,
  };
}

export function steerSimulatedRun(
  run: VesperRunRecord,
  params: {
    readonly message: string;
    readonly author?: string;
    readonly channel: 'web' | 'slack' | 'github' | 'linear';
  },
): VesperRunRecord {
  const now = new Date().toISOString();
  const note: ThreadSteeringMessage = {
    id: `steer_${randomHex(4)}`,
    author: params.author?.trim() || 'reviewer@company.com',
    channel: params.channel,
    message: params.message.trim(),
    createdAt: now,
  };
  return {
    ...run,
    steeringMessages: [...run.steeringMessages, note],
    updatedAt: now,
  };
}
