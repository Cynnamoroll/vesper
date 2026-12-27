'use client';

import { useState } from 'react';

interface PipelineStage {
  readonly id: string;
  readonly step: string;
  readonly title: string;
  readonly subtitle: string;
  readonly pkg: string;
  readonly primitive: string;
  readonly signature: string;
  readonly summary: string;
  readonly invariants: ReadonlyArray<string>;
}

const STAGES: ReadonlyArray<PipelineStage> = [
  {
    id: 'channels',
    step: '01',
    title: 'Multiplayer Channels',
    subtitle: 'Slack · GitHub · Web',
    pkg: 'eve/channels',
    primitive: 'ChannelIngress',
    signature: `defineChannelRoute({
  channels: ['slack', 'github', 'linear', 'web'],
  onApprove: (decision) => approveDroidRun(decision),
})`,
    summary:
      'Every team member can initiate, steer, or approve a Factory Droid coding run from Slack, GitHub PR threads, Linear issues, or the Next.js workbench.',
    invariants: [
      'Per-person HITL approval cards map directly to Droid tool confirmations',
      'Thread steering appends context into active or paused durable runs',
      'Outbound status sync tags every Factory update with external=eve',
    ],
  },
  {
    id: 'eve-workflows',
    step: '02',
    title: 'eve 1.0 Workflows',
    subtitle: '"use workflow" · step',
    pkg: '@vesper/eve-extension-droid',
    primitive: 'DroidCheckpointStore',
    signature: `export async function executeDroidRunWorkflow(
  input: DroidRunInput,
  ctx: WorkflowToolContext,
): Promise<DroidRunOutput> // "use workflow"`,
    summary:
      'Durable workflow execution persists Droid session IDs, pending approval correlation IDs, and git metadata via a pluggable DroidCheckpointStore (FileDroidCheckpointStore locally; Redis/Postgres/KV in production) and @workflow/world-vercel.',
    invariants: [
      'Idempotent step keys prevent duplicate commits or PRs across retries',
      'turn.paused survives serverless restarts and cold resumes cleanly',
      'Handles sandbox.session.expiring webhooks before lease eviction',
    ],
  },
  {
    id: 'harness',
    step: '03',
    title: '@vesper/harness-droid',
    subtitle: 'HarnessV2 · Bridge',
    pkg: '@vesper/harness-droid',
    primitive: 'createDroidHarness(): DroidHarness',
    signature: `export function createDroidHarness(
  config: DroidHarnessConfig = {},
): DroidHarness<DroidBuiltinTools>`,
    summary:
      'Implements Vercel AI SDK HarnessV2 over @factory/droid-sdk/node, streaming structured parts while enforcing repository autonomy ceilings.',
    invariants: [
      'Never silently elevates requested autonomy above maxAutonomyCeiling',
      'Translates eve allow/deny into Factory ToolConfirmationOutcome',
      'Preserves AGENTS.md, .factory/skills, and custom droids automatically',
    ],
  },
  {
    id: 'sandbox',
    step: '04',
    title: 'VercelSandbox Snapshots',
    subtitle: 'SHA-256 · Zero Keys',
    pkg: '@vesper/eve-extension-droid/sandbox',
    primitive: 'createDroidSandboxEnvironment',
    signature: `createDroidSandboxEnvironment({
  droidVersion: '1.28.0',
  droidSha256: PINNED_DROID_SHA256,
  networkPolicyAllow: ['api.factory.ai', 'downloads.factory.ai', 'ai-gateway.vercel.sh'],
})`,
    summary:
      'Prepares fast-booting Vercel Sandbox snapshots with a pinned Factory Droid release and strict networkPolicy.allow egress allowlists.',
    invariants: [
      'Verifies 64-char SHA-256 checksum on every Droid binary install',
      'Disables auto-updates (FACTORY_DROID_AUTO_UPDATE_ENABLED=false)',
      'Rejects snapshot-baked secrets; injects OIDC/keys strictly at runtime',
    ],
  },
  {
    id: 'droid-engine',
    step: '05',
    title: 'Factory Droid Engine',
    subtitle: 'AGENTS.md · resume()',
    pkg: '@factory/droid-sdk',
    primitive: 'resumeSession(sessionId)',
    signature: `const session = await client.resumeSession(checkpoint.sessionId, {
  confirmationOutcome: ToolConfirmationOutcome.ProceedOnce,
})`,
    summary:
      'Runs Factory Droid natively inside the isolated sandbox with repo-native rules, pausing cleanly on sensitive tool calls and resuming via resumeSession(sessionId).',
    invariants: [
      'Exact-once tool execution on checkpoint resume without replaying prior steps',
      'Captures unified git diff, commit SHA, branch, and PR URL on completion',
      'Supports optional /handoff-to-eve zero-footprint team skill',
    ],
  },
  {
    id: 'observability',
    step: '06',
    title: 'Agent Runs & Gateway',
    subtitle: 'OTel · OIDC Token',
    pkg: 'Vercel Agent Runs',
    primitive: 'createDroidEventMapper',
    signature: `createDroidEventMapper({
  sessionId,
  emitOtelSpans: true, // vesper.droid.turn + vesper.droid.tool.*
  tracer: trace.getTracer('@vesper/harness-droid'),
})`,
    summary:
      'Emits structured OpenTelemetry child spans (vesper.droid.turn and vesper.droid.tool.*) correlated to Vercel Agent Runs and routes inference through Vercel AI Gateway.',
    invariants: [
      '100% trace sampling on /eve/v1 and /.well-known/workflow endpoints',
      'Propagates traceId across webhook triggers, checkpoints, and status envelopes',
      'Zero static long-lived secrets when using VERCEL_OIDC_TOKEN federation',
    ],
  },
];

export function ArchitectureDiagram() {
  const [activeId, setActiveId] = useState<string>('harness');
  const active = STAGES.find((s) => s.id === activeId) ?? STAGES[0]!;

  return (
    <div data-testid="architecture-diagram">
      <div className="pipeline-rail" role="tablist" aria-label="Vesper architecture stages">
        {STAGES.map((stage, index) => {
          const isActive = stage.id === active.id;
          return (
            <button
              key={stage.id}
              type="button"
              role="tab"
              aria-selected={isActive}
              onClick={() => setActiveId(stage.id)}
              className={`pipeline-node${isActive ? ' active' : ''}`}
              data-testid={`pipeline-stage-${stage.id}`}
            >
              <div className="pipeline-node-head">
                <span className="pipeline-step-num">{stage.step}</span>
                {index < STAGES.length - 1 ? (
                  <span className="pipeline-arrow" aria-hidden="true">
                    →
                  </span>
                ) : null}
              </div>
              <span className="pipeline-node-title">{stage.title}</span>
              <span className="pipeline-node-sub">{stage.subtitle}</span>
            </button>
          );
        })}
      </div>

      <div className="pipeline-inspector" role="tabpanel" data-testid="pipeline-detail">
        <div className="pipeline-inspector-col">
          <div className="pipeline-meta-row">
            <span style={{ color: 'var(--text-pure)' }}>STAGE {active.step}</span>
            <span className="pipeline-divider">/</span>
            <span>{active.pkg}</span>
            <span className="pipeline-divider">/</span>
            <span style={{ color: 'var(--text-tertiary)' }}>{active.primitive}</span>
          </div>
          <h3
            style={{
              fontSize: '17px',
              fontWeight: 600,
              letterSpacing: '-0.02em',
              color: 'var(--text-pure)',
              marginBottom: '8px',
            }}
          >
            {active.title}
          </h3>
          <p className="pane-muted">{active.summary}</p>
          <pre className="pipeline-signature">
            <code>{active.signature}</code>
          </pre>
        </div>

        <div className="pipeline-inspector-col">
          <div className="field-label">Verified Runtime Invariants</div>
          <ul className="invariant-list">
            {active.invariants.map((item) => (
              <li key={item} className="invariant-item">
                <span className="invariant-dash" aria-hidden="true">
                  —
                </span>
                <span>{item}</span>
              </li>
            ))}
          </ul>
        </div>
      </div>
    </div>
  );
}
