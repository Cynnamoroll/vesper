import type { Metadata } from 'next';
import Link from 'next/link';
import { SystemDiagrams } from '@/components/SystemDiagrams';

export const metadata: Metadata = {
  title: 'Documentation — Vesper (Factory Droid for Vercel eve 1.0)',
  description:
    'Complete technical reference for @vesper/harness-droid, @vesper/eve-extension-droid, droid-plugin-vercel-eve, @vesper/swarm-status-bridge, self-hosting, and production hardening.',
};

const DOC_SECTIONS = [
  { id: 'overview', num: '01', label: 'Overview & Architecture' },
  { id: 'quickstart', num: '02', label: 'Quickstart' },
  { id: 'harness-droid', num: '03', label: '@vesper/harness-droid' },
  { id: 'eve-extension-droid', num: '04', label: '@vesper/eve-extension-droid' },
  { id: 'plugin-and-bridge', num: '05', label: 'Plugin & Swarm Bridge' },
  { id: 'self-hosting', num: '06', label: 'Self-Hosting on Vercel' },
  { id: 'hardening', num: '07', label: 'Production Hardening' },
] as const;

const HARNESS_CONFIG_ROWS = [
  {
    field: 'droidVersion',
    type: 'string (semver)',
    defaultVal: "'1.28.0'",
    description: 'Pinned Factory Droid CLI release installed into the sandbox snapshot.',
  },
  {
    field: 'droidSha256',
    type: 'string (64-hex)',
    defaultVal: 'DEFAULT_DROID_SHA256',
    description: 'Expected SHA-256 digest verified before any tool executes.',
  },
  {
    field: 'defaultAutonomy',
    type: "'off' | 'low' | 'medium' | 'high'",
    defaultVal: "'low'",
    description: 'Default session autonomy level. Validated <= maxAutonomyCeiling.',
  },
  {
    field: 'maxAutonomyCeiling',
    type: "'off' | 'low' | 'medium' | 'high'",
    defaultVal: "'medium'",
    description: 'Repository safety ceiling that Droid may never silently exceed.',
  },
  {
    field: 'model',
    type: 'string | undefined',
    defaultVal: 'undefined',
    description: 'Optional Vercel AI Gateway model ID (e.g. anthropic/claude-sonnet-4.6).',
  },
  {
    field: 'emitOtelSpans',
    type: 'boolean',
    defaultVal: 'true',
    description: 'Emits vesper.droid.turn and vesper.droid.tool.* OTel spans for Agent Runs.',
  },
  {
    field: 'networkPolicy',
    type: 'DroidNetworkPolicy',
    defaultVal: 'api.factory.ai, downloads.factory.ai, ai-gateway.vercel.sh',
    description: 'Explicit outbound hostname allowlist plus optional allowed/denied CIDRs.',
  },
  {
    field: 'budgetCapUsd',
    type: 'number | undefined',
    defaultVal: 'undefined',
    description: 'Optional per-turn USD cap; aborts cleanly with partial diff when exceeded.',
  },
  {
    field: 'wallClockTimeoutMs',
    type: 'number | undefined',
    defaultVal: 'undefined',
    description: 'Optional per-turn wall-clock timeout in ms returning DroidGuardrailAbortMetadata.',
  },
  {
    field: 'preserveFactoryProjectRules',
    type: 'boolean',
    defaultVal: 'true',
    description: 'Guarantees AGENTS.md, .factory/skills, and custom droids stay intact.',
  },
  {
    field: 'runtimeCredentials',
    type: 'DroidRuntimeCredentials',
    defaultVal: 'undefined',
    description: 'Runtime-only VERCEL_OIDC_TOKEN, FACTORY_API_KEY, or AI Gateway headers.',
  },
] as const;

const EXTENSION_CONFIG_ROWS = [
  {
    field: 'droidVersion',
    type: 'pinned semver',
    defaultVal: "'1.28.0'",
    notes: 'Matches snapshot binary version with FACTORY_DROID_AUTO_UPDATE_ENABLED=false.',
  },
  {
    field: 'droidSha256',
    type: '64-char hex',
    defaultVal: 'DEFAULT_DROID_SHA256',
    notes: 'Checked during prepareDroidVercelSandboxSession before snapshot commit.',
  },
  {
    field: 'defaultAutonomy',
    type: 'DroidAutonomyLevel',
    defaultVal: "'low'",
    notes: 'Rejected by Zod superRefine if higher than maxAutonomyCeiling.',
  },
  {
    field: 'maxAutonomyCeiling',
    type: 'DroidAutonomyLevel',
    defaultVal: "'medium'",
    notes: 'Enforced across droid_run inputs and HITL ToolConfirmationOutcome approvals.',
  },
  {
    field: 'model',
    type: 'string?',
    defaultVal: 'undefined',
    notes: 'Forwarded to Droid sessions and Vercel AI Gateway routing.',
  },
  {
    field: 'emitOtelSpans',
    type: 'boolean',
    defaultVal: 'true',
    notes: 'Attaches droid.session_id, droid.autonomy, and approval outcomes to spans.',
  },
  {
    field: 'wallClockTimeoutMs',
    type: 'positive int',
    defaultVal: '900000 (15m)',
    notes: 'Per-run timeout guardrail enforced inside durable workflow steps.',
  },
  {
    field: 'budgetCapUsd',
    type: 'positive number?',
    defaultVal: 'undefined',
    notes: 'Optional spend cap per droid_run workflow execution.',
  },
  {
    field: 'networkPolicyAllow',
    type: 'string[]',
    defaultVal: 'DEFAULT_DROID_NETWORK_ALLOWLIST',
    notes: 'Explicit hostnames only; wildcard entries (*) fail schema validation.',
  },
  {
    field: 'approvalPolicy',
    type: "'auto' | 'always' | 'once'",
    defaultVal: "'auto'",
    notes: 'Mapped via buildDroidToolApprovalPolicy onto eve/tools/approval.',
  },
] as const;

const DEPLOY_VERCEL_URL =
  'https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2FCynnamoroll%2Fvesper&project-name=vesper-droid&repository-name=vesper-droid&env=VERCEL_WEBHOOK_SECRET,FACTORY_API_KEY';

export default function DocsPage() {
  return (
    <div className="docs-shell" data-testid="docs-page">
      <aside className="docs-sidebar" aria-label="Documentation sections">
        <div className="docs-sidebar-sticky">
          <div className="docs-sidebar-header">
            <span className="eyebrow">VESPER DOCS</span>
            <span className="mono" style={{ fontSize: '11px', color: 'var(--text-muted)' }}>
              v0.1.0 · eve 1.0
            </span>
          </div>

          <nav className="docs-nav-list">
            {DOC_SECTIONS.map((section) => (
              <a
                key={section.id}
                href={`#${section.id}`}
                className="docs-nav-link"
                data-testid={`docs-nav-${section.id}`}
              >
                <span className="docs-nav-num mono">{section.num}</span>
                <span>{section.label}</span>
              </a>
            ))}
          </nav>

          <div className="docs-sidebar-footer">
            <Link href="/demo" className="btn btn-primary btn-sm" style={{ width: '100%' }}>
              Open Workbench
            </Link>
            <Link href="/" className="btn btn-ghost btn-sm" style={{ width: '100%' }}>
              Back to Overview
            </Link>
          </div>
        </div>
      </aside>

      <article className="docs-content">
        <header className="docs-hero">
          <span className="crosshair-tl" aria-hidden="true" />
          <span className="crosshair-tr" aria-hidden="true" />
          <div className="eyebrow">TECHNICAL DOCUMENTATION</div>
          <h1 className="docs-title">Vesper Reference &amp; Operations Guide</h1>
          <p className="docs-lead">
            Everything required to run Factory Droid natively inside Vercel <code>eve 1.0</code>{' '}
            durable workflows, AI SDK <code>HarnessV2</code>, snapshot-backed{' '}
            <code>VercelSandbox</code> instances, and 100%-sampled Agent Runs OpenTelemetry.
          </p>
          <div className="docs-quick-links mono">
            <a href="#harness-droid">@vesper/harness-droid</a>
            <span>·</span>
            <a href="#eve-extension-droid">@vesper/eve-extension-droid</a>
            <span>·</span>
            <a href="#plugin-and-bridge">Plugin &amp; Swarm Bridge</a>
            <span>·</span>
            <a href="#self-hosting">Self-Hosting Guide</a>
          </div>
        </header>

        {/* 1. Overview & Architecture */}
        <section id="overview" className="docs-section" data-testid="docs-section-overview">
          <div className="docs-section-eyebrow mono">01 / OVERVIEW &amp; ARCHITECTURE</div>
          <h2 className="docs-h2">Why Vesper Exists: Bridging Factory Droid &amp; Vercel eve</h2>
          <p className="docs-p">
            Vesper is a strictly additive four-package TypeScript stack connecting Factory
            Droid&apos;s official SDK (<code>@factory/droid-sdk/node</code>) with Vercel{' '}
            <code>eve 1.0</code> and AI SDK <code>HarnessV2</code>. It never replaces Factory CLI,
            Factory App, Factory Environments, or Vercel AI Gateway.
          </p>

          <div className="docs-bridge-grid" data-testid="docs-why-vesper">
            <div className="docs-bridge-card">
              <div className="mono docs-bridge-eyebrow">FACTORY DROID BRINGS</div>
              <p className="docs-p-sm">
                <code>@factory/droid-sdk/node</code>, repository <code>AGENTS.md</code>,{' '}
                <code>.factory/skills</code>, custom droids, <code>ToolConfirmationOutcome</code>,
                and Sign in with Vercel for AI Gateway.
              </p>
            </div>
            <div className="docs-bridge-card">
              <div className="mono docs-bridge-eyebrow">VERCEL EVE 1.0 BRINGS</div>
              <p className="docs-p-sm">
                Durable workflows (<code>turn.paused</code> across hours or days), multiplayer
                Slack/GitHub/Linear/Web channels, <code>VercelSandbox</code> snapshots, and Agent
                Runs OTel.
              </p>
            </div>
            <div className="docs-bridge-card docs-bridge-card-highlight">
              <div className="mono docs-bridge-eyebrow text-pure">VESPER SOLVES THE GAP</div>
              <p className="docs-p-sm">
                Supplies the missing Factory Droid <code>HarnessV2</code> adapter, replaces
                black-box execution with streaming tool spans in Agent Runs, bridges{' '}
                <code>ToolConfirmationOutcome</code> to <code>eve/tools/approval</code>, and pins
                SHA-256 <code>VercelSandbox</code> snapshots with expiration checkpoints.
              </p>
            </div>
          </div>

          <div className="docs-diagram-wrap">
            <SystemDiagrams testIdPrefix="docs-diagrams" />
          </div>

          <div className="docs-table-wrap">
            <table className="docs-table">
              <thead>
                <tr>
                  <th>Package</th>
                  <th>Role</th>
                  <th>Key Primitives</th>
                </tr>
              </thead>
              <tbody>
                <tr>
                  <td className="mono text-pure">@vesper/harness-droid</td>
                  <td>AI SDK HarnessV2 adapter &amp; sandbox bootstrap</td>
                  <td className="mono">createDroidHarness(), DroidEventMapper, DroidApprovalBridge</td>
                </tr>
                <tr>
                  <td className="mono text-pure">@vesper/eve-extension-droid</td>
                  <td>eve 1.0 extension, durable tools &amp; evals</td>
                  <td className="mono">defineExtension, droid_run, droid_status, eve eval</td>
                </tr>
                <tr>
                  <td className="mono text-pure">@vesper/droid-plugin-vercel-eve</td>
                  <td>Zero-footprint Factory Droid handoff skill</td>
                  <td className="mono">/handoff-to-eve (explicit user trigger only)</td>
                </tr>
                <tr>
                  <td className="mono text-pure">@vesper/swarm-status-bridge</td>
                  <td>Zero-ingress outbound status attribution</td>
                  <td className="mono">postEveRunStatus, updateExternalBoardWithCas</td>
                </tr>
              </tbody>
            </table>
          </div>
        </section>

        {/* 2. Quickstart */}
        <section id="quickstart" className="docs-section" data-testid="docs-section-quickstart">
          <div className="docs-section-eyebrow mono">02 / QUICKSTART</div>
          <h2 className="docs-h2">Local Development, Workbench &amp; Verification</h2>
          <p className="docs-p">
            Node <code>24.24.0</code> is pinned via <code>.mise.toml</code>. Install dependencies
            at the monorepo root, launch the Next.js 16 workbench or <code>eve dev</code>, and run
            both the Vitest suite and <code>e2e.com</code> headless browser tests.
          </p>

          <div className="code-frame">
            <div className="code-frame-head">
              <span style={{ color: 'var(--text-secondary)' }}>monorepo install &amp; checks</span>
              <span style={{ color: 'var(--text-muted)' }}>mise · node 24.24.0</span>
            </div>
            <pre className="code-pre">
              <code>{`# 1. Install pinned Node 24.24.0 and workspace packages
mise install
mise x node@24.24.0 -- npm install

# 2. Run static checks, build all @vesper/* packages, and execute unit tests
mise x node@24.24.0 -- npm run lint
mise x node@24.24.0 -- npm run typecheck
mise x node@24.24.0 -- npm run build
mise x node@24.24.0 -- npm test

# 3. Run local workbench (or eve dev for full workflow runtime)
mise x node@24.24.0 -- npm run dev --workspace=@vesper/demo
# Open http://localhost:3000, http://localhost:3000/docs, and http://localhost:3000/demo`}</code>
            </pre>
          </div>

          <div className="code-frame" style={{ marginTop: '16px' }}>
            <div className="code-frame-head">
              <span style={{ color: 'var(--text-secondary)' }}>e2e.com browser verification</span>
              <span style={{ color: 'var(--text-muted)' }}>apps/demo</span>
            </div>
            <pre className="code-pre">
              <code>{`# Start production standalone server on 127.0.0.1:3417 and run e2e.com suite
cd apps/demo
VESPER_STANDALONE_DEMO=1 mise x node@24.24.0 -- npx next start -H 127.0.0.1 -p 3417 &
SERVER_PID=$!
mise x node@24.24.0 -- npx e2e run
kill "$SERVER_PID"`}</code>
            </pre>
          </div>
        </section>

        {/* 3. @vesper/harness-droid API Reference */}
        <section id="harness-droid" className="docs-section" data-testid="docs-section-harness">
          <div className="docs-section-eyebrow mono">03 / API REFERENCE</div>
          <h2 className="docs-h2">@vesper/harness-droid</h2>
          <p className="docs-p">
            Implements Vercel AI SDK <code>HarnessV2</code> directly over{' '}
            <code>@factory/droid-sdk/node</code>. Use this package standalone inside any Next.js
            route or agent loop, or compose it inside <code>@vesper/eve-extension-droid</code>.
          </p>

          <h3 className="docs-h3">Core Exported Functions &amp; Classes</h3>
          <div className="docs-export-grid">
            <div className="docs-export-card">
              <div className="mono text-pure">createDroidHarness(config?) / droid</div>
              <p className="docs-p-sm">
                Constructs a validated <code>DroidHarness</code> implementing{' '}
                <code>HarnessV2</code> (with <code>droid</code> exported as the pre-built default
                instance), supporting streaming, durable checkpoint state, budget/wall-clock
                guardrails, and autonomy ceiling checks.
              </p>
            </div>
            <div className="docs-export-card">
              <div className="mono text-pure">createDroidHarnessSandboxTemplate(opts)</div>
              <p className="docs-p-sm">
                Builds a secret-free <code>HarnessV1SandboxTemplate</code> using{' '}
                <code>buildDroidBootstrapRecipe</code>, <code>validateNoBakedSecrets</code>,{' '}
                <code>verifySha256Digest</code>, and <code>toHarnessNetworkPolicy</code>.
              </p>
            </div>
            <div className="docs-export-card">
              <div className="mono text-pure">DroidEventMapper / createDroidEventMapper</div>
              <p className="docs-p-sm">
                Maps <code>DroidStreamEvent</code>, <code>ToolUse</code>, <code>thinking</code>,
                and <code>completion</code> frames into <code>HarnessV2StreamPart</code> chunks and
                parent-child OpenTelemetry spans (<code>vesper.droid.turn</code> →{' '}
                <code>vesper.droid.tool.*</code>).
              </p>
            </div>
            <div className="docs-export-card">
              <div className="mono text-pure">DroidApprovalBridge</div>
              <p className="docs-p-sm">
                Bridges Factory <code>ClientPermissionHandler</code> requests to durable{' '}
                <code>suspend</code> or in-band <code>await</code> approvals with deterministic{' '}
                <code>computeApprovalCorrelationId</code> and <code>AutonomyCeilingError</code>{' '}
                enforcement.
              </p>
            </div>
          </div>

          <h3 className="docs-h3">DroidHarnessConfig Reference</h3>
          <div className="docs-table-wrap" data-testid="docs-harness-config-table">
            <table className="docs-table">
              <thead>
                <tr>
                  <th>Option</th>
                  <th>Type</th>
                  <th>Default</th>
                  <th>Behavior</th>
                </tr>
              </thead>
              <tbody>
                {HARNESS_CONFIG_ROWS.map((row) => (
                  <tr key={row.field}>
                    <td className="mono text-pure">{row.field}</td>
                    <td className="mono">{row.type}</td>
                    <td className="mono">{row.defaultVal}</td>
                    <td>{row.description}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="code-frame" style={{ marginTop: '18px' }}>
            <div className="code-frame-head">
              <span style={{ color: 'var(--text-secondary)' }}>harness-usage.ts</span>
              <span style={{ color: 'var(--text-muted)' }}>@vesper/harness-droid</span>
            </div>
            <pre className="code-pre">
              <code>{`import {
  createDroidEventMapper,
  createDroidHarness,
  createDroidHarnessSandboxTemplate,
  DroidApprovalBridge,
} from '@vesper/harness-droid';

export const harness = createDroidHarness({
  droidVersion: '1.28.0',
  defaultAutonomy: 'low',
  maxAutonomyCeiling: 'medium',
  model: 'anthropic/claude-sonnet-4.6',
  emitOtelSpans: true,
  budgetCapUsd: 2.5,
  wallClockTimeoutMs: 10 * 60 * 1000,
  preserveFactoryProjectRules: true,
});

export const sandboxTemplate = createDroidHarnessSandboxTemplate({
  droidVersion: '1.28.0',
  networkPolicy: { allow: ['api.factory.ai', 'downloads.factory.ai', 'ai-gateway.vercel.sh'] },
});`}</code>
            </pre>
          </div>
        </section>

        {/* 4. @vesper/eve-extension-droid Reference */}
        <section
          id="eve-extension-droid"
          className="docs-section"
          data-testid="docs-section-extension"
        >
          <div className="docs-section-eyebrow mono">04 / EVE 1.0 EXTENSION</div>
          <h2 className="docs-h2">@vesper/eve-extension-droid</h2>
          <p className="docs-p">
            Mounts Factory Droid into a Vercel <code>eve 1.0</code> agent using{' '}
            <code>defineExtension</code>, durable <code>defineWorkflowTool</code> executions,
            snapshot sandbox helpers, lease-expiration webhook handling, and built-in{' '}
            <code>eve eval</code> fixtures.
          </p>

          <h3 className="docs-h3">defineExtension Config Schema</h3>
          <div className="docs-table-wrap" data-testid="docs-extension-schema-table">
            <table className="docs-table">
              <thead>
                <tr>
                  <th>Field</th>
                  <th>Schema</th>
                  <th>Default</th>
                  <th>Validation &amp; Runtime Rule</th>
                </tr>
              </thead>
              <tbody>
                {EXTENSION_CONFIG_ROWS.map((row) => (
                  <tr key={row.field}>
                    <td className="mono text-pure">{row.field}</td>
                    <td className="mono">{row.type}</td>
                    <td className="mono">{row.defaultVal}</td>
                    <td>{row.notes}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <h3 className="docs-h3">Durable Tools, Sandbox Lifecycle &amp; Evals</h3>
          <div className="docs-export-grid">
            <div className="docs-export-card">
              <div className="mono text-pure">createDroidSandboxEnvironment(opts)</div>
              <p className="docs-p-sm">
                Wraps <code>VercelSandbox.environment(&#123; prepare &#125;)</code>. Calls{' '}
                <code>assertNoSnapshotSecrets</code>, verifies the installed binary SHA-256, blocks{' '}
                <code>169.254.169.254/32</code>, and sets{' '}
                <code>FACTORY_DROID_AUTO_UPDATE_ENABLED=false</code>.
              </p>
            </div>
            <div className="docs-export-card">
              <div className="mono text-pure">droid_run &amp; droid_status</div>
              <p className="docs-p-sm">
                Workflow tools built on <code>defineWorkflowTool</code> and{' '}
                <code>eve/tools/approval</code>. <code>droid_run</code> checkpoints under{' '}
                <code>computeWorkflowStepKey</code> and resumes via{' '}
                <code>resumeSession(sessionId)</code>; <code>droid_status</code> inspects pending
                approvals, usage, and trace correlation.
              </p>
            </div>
            <div className="docs-export-card">
              <div className="mono text-pure">handleSandboxExpiringWebhook(req, opts)</div>
              <p className="docs-p-sm">
                Constant-time verifies <code>x-vercel-signature</code> for{' '}
                <code>sandbox.session.expiring</code> events, snapshots git{' '}
                <code>commitSha</code>/<code>branch</code>/<code>diff</code> and Droid{' '}
                <code>sessionId</code> into <code>DroidCheckpointStore</code> before eviction.
              </p>
            </div>
            <div className="docs-export-card">
              <div className="mono text-pure">eve eval (droid-harness.eval.ts)</div>
              <p className="docs-p-sm">
                Regression evaluation fixtures verifying autonomy ceiling rejections, HITL
                pause/resume idempotency, zero duplicate commits on replay, and OTel span emission.
              </p>
            </div>
            <div className="docs-export-card">
              <div className="mono text-pure">workstream_handoff (@factory/droid-sdk/api)</div>
              <p className="docs-p-sm">
                Typed <code>eve</code> tool and <code>createFactoryWorkstreamBridge()</code>{' '}
                wrapping <code>createWorkstream</code>, <code>listWorkstreams</code>,{' '}
                <code>listHomeWorkstreams</code>, and <code>getMessages</code> for bidirectional
                Factory Workstreams ↔ Vercel <code>eve</code> handoffs.
              </p>
            </div>
            <div className="docs-export-card">
              <div className="mono text-pure">enqueueDroidRun &amp; createDroidQueueConsumer</div>
              <p className="docs-p-sm">
                Durable <code>@vercel/queue</code> producer and <code>handleCallback</code>{' '}
                consumer keyed by <code>stepKey</code> as <code>idempotencyKey</code>, decoupling
                webhook bursts through <code>/api/queues/droid-dispatch</code>.
              </p>
            </div>
          </div>

          <div className="code-frame" style={{ marginTop: '18px' }}>
            <div className="code-frame-head">
              <span style={{ color: 'var(--text-secondary)' }}>agent/extensions/droid.ts</span>
              <span style={{ color: 'var(--text-muted)' }}>eve 1.0 extension</span>
            </div>
            <pre className="code-pre">
              <code>{`import droidExtension from '@vesper/eve-extension-droid';
import { droidExtensionConfigSchema } from '@vesper/eve-extension-droid/extension';

export default droidExtension(
  droidExtensionConfigSchema.parse({
    droidVersion: '1.28.0',
    defaultAutonomy: 'low',
    maxAutonomyCeiling: 'medium',
    model: 'anthropic/claude-sonnet-4.6',
    approvalPolicy: 'auto',
    wallClockTimeoutMs: 15 * 60 * 1000,
    networkPolicyAllow: [
      'api.factory.ai',
      'downloads.factory.ai',
      'ai-gateway.vercel.sh',
      'github.com',
    ],
  }),
);`}</code>
            </pre>
          </div>
        </section>

        {/* 5. Factory Plugin & Swarm Bridge */}
        <section
          id="plugin-and-bridge"
          className="docs-section"
          data-testid="docs-section-plugin-bridge"
        >
          <div className="docs-section-eyebrow mono">05 / PLUGIN &amp; STATUS BRIDGE</div>
          <h2 className="docs-h2">Factory Plugin &amp; Swarm Status Bridge</h2>
          <p className="docs-p">
            Both optional ecosystem packages preserve strict non-interception and zero-impersonation
            boundaries with Factory Droid and <code>swarm-mcp</code>.
          </p>

          <h3 className="docs-h3">droid-plugin-vercel-eve (/handoff-to-eve)</h3>
          <div className="docs-callout">
            <div className="docs-callout-title mono">NON-INTERCEPTION CONTRACT</div>
            <p className="docs-p-sm">
              Ships with <code>disable-model-invocation: true</code>, zero background hooks, zero
              tool interceptors, and zero hosted bridge servers. It executes strictly when a
              developer types <code>/handoff-to-eve</code>, POSTs git metadata (never raw secrets)
              to <code>VESPER_EVE_ENDPOINT_URL</code>, returns <code>runId</code>,{' '}
              <code>traceUrl</code>, and <code>threadUrl</code>, and hands control back immediately.
            </p>
          </div>

          <h3 className="docs-h3">@vesper/swarm-status-bridge</h3>
          <p className="docs-p">
            Posts outbound run status updates into Factory sessions via{' '}
            <code>@factory/droid-sdk/api</code> with deterministic <code>Idempotency-Key</code>{' '}
            headers and explicit external attribution. Any attempt to pass{' '}
            <code>assemblySessionId</code> or an internal <code>sender</code> throws{' '}
            <code>ExternalAttributionError</code>.
          </p>

          <div className="code-frame">
            <div className="code-frame-head">
              <span style={{ color: 'var(--text-secondary)' }}>outbound status envelope format</span>
              <span style={{ color: 'var(--text-muted)' }}>formatEveStatusEnvelope()</span>
            </div>
            <pre className="code-pre">
              <code>{`[external=eve runId=eve_run_4c21 trace=9b2e8c0147f2a8b9139f4a21c8e7b10d status=paused]
Preview self-heal prepared diff for deployment dpl_9f41c8a2; awaiting git push approval.
git: branch=vesper/fix-dpl_9f41c8a2 commit=7d3e9a1
traceUrl: https://vercel.com/acme/vesper/observability/traces/9b2e8c0147f2a8b9139f4a21c8e7b10d
approval_pending: tool=Bash correlation=apr_9c11f8 reason=git push requires HITL approval`}</code>
            </pre>
          </div>

          <div className="code-frame" style={{ marginTop: '16px' }}>
            <div className="code-frame-head">
              <span style={{ color: 'var(--text-secondary)' }}>opt-in CAS board updates</span>
              <span style={{ color: 'var(--text-muted)' }}>updateExternalBoardWithCas()</span>
            </div>
            <pre className="code-pre">
              <code>{`import { updateExternalBoardWithCas } from '@vesper/swarm-status-bridge';

// Throws ExternalWriterOptInError unless allowExternalWriters: true is explicitly set
await updateExternalBoardWithCas({
  allowExternalWriters: true,
  adapter: externalBoardAdapter,
  runId: 'eve_run_4c21',
  traceId: '9b2e8c0147f2a8b9139f4a21c8e7b10d',
  maxRetries: 5,
  updater: (board) => ({ ...board, status: 'completed' }),
});`}</code>
            </pre>
          </div>
        </section>

        {/* 6. Self-Hosting on Vercel + Factory */}
        <section
          id="self-hosting"
          className="docs-section"
          data-testid="docs-section-self-hosting"
        >
          <div className="docs-section-eyebrow mono">06 / SELF-HOSTING GUIDE</div>
          <h2 className="docs-h2">Self-Hosting on Vercel + Factory</h2>
          <p className="docs-p">
            Deploy Vesper directly into your organization&apos;s Vercel team with zero Dockerfiles,
            zero Kubernetes clusters, and native OIDC federation.
          </p>

          <div className="self-host-actions" style={{ marginTop: '16px', marginBottom: '20px' }}>
            <a
              href={DEPLOY_VERCEL_URL}
              target="_blank"
              rel="noreferrer"
              className="btn btn-primary"
            >
              ▲ Deploy with Vercel
            </a>
            <Link href="/demo" className="btn btn-secondary">
              Inspect Live Workbench
            </Link>
          </div>

          <ol className="docs-steps-list">
            <li>
              <div className="docs-step-title">1. Link Project &amp; Enable OIDC Federation</div>
              <p className="docs-p-sm">
                Run <code>npx eve link</code> to bind <code>VERCEL_TEAM_ID</code> and{' '}
                <code>VERCEL_PROJECT_ID</code>. In Vercel production and preview deployments,{' '}
                <code>VERCEL_OIDC_TOKEN</code> is automatically minted per invocation and takes
                strict precedence over static <code>VERCEL_TOKEN</code>.
              </p>
            </li>
            <li>
              <div className="docs-step-title">2. Validate Secrets &amp; Preflight Configuration</div>
              <p className="docs-p-sm">
                Generate a 32+ byte <code>VERCEL_WEBHOOK_SECRET</code> (<code>openssl rand -hex 32</code>),
                configure <code>FACTORY_API_KEY</code> or Factory&apos;s{' '}
                <strong>Sign in with Vercel AI Gateway</strong> (<code>VESPER_MODEL</code> routed
                via <code>VERCEL_OIDC_TOKEN</code>), and verify with the non-destructive CLI:
              </p>
              <pre className="docs-inline-pre">
                <code>{`npm run setup:self-host -- --check
npm run setup:self-host -- --check --json`}</code>
              </pre>
            </li>
            <li>
              <div className="docs-step-title">
                3. Configure 100% Agent Runs Tracing, Build &amp; Deploy
              </div>
              <pre className="docs-inline-pre">
                <code>{`npx eve build
vercel traces config --sample-rate 1.0 --route /eve/v1 --route /.well-known/workflow
npx eve deploy`}</code>
              </pre>
            </li>
            <li>
              <div className="docs-step-title">4. Register Vercel Account Webhooks</div>
              <p className="docs-p-sm">
                Create two Team Webhooks sharing <code>VERCEL_WEBHOOK_SECRET</code>:
                <br />· <code>/api/webhooks/vercel-deployment</code> subscribed to{' '}
                <code>deployment.error</code> and <code>deployment.succeeded</code>
                <br />· <code>/api/webhooks/vercel-sandbox</code> subscribed to{' '}
                <code>sandbox.session.expiring</code>
              </p>
            </li>
            <li>
              <div className="docs-step-title">
                5. Connect Vercel Queues, Chat SDK (Slack, GitHub) &amp; Streamdown Workbench
              </div>
              <p className="docs-p-sm">
                Point Slack and GitHub webhooks at <code>/api/chat/webhooks/slack</code> and{' '}
                <code>/api/chat/webhooks/github</code> powered by Vercel&apos;s <code>chat</code>{' '}
                SDK (<code>@chat-adapter/slack</code>, <code>@chat-adapter/github</code>) for{' '}
                <code>@vesper</code> mentions, thread steering, and interactive{' '}
                <code>Approve Once</code> / <code>Deny</code> cards. Route burst dispatch through{' '}
                <code>@vercel/queue</code> at <code>/api/queues/droid-dispatch</code> (
                <code>VERCEL_QUEUE_TOPIC</code>), and inspect live streaming output rendered via{' '}
                <code>streamdown</code> on <code>/demo</code>.
              </p>
            </li>
          </ol>
        </section>

        {/* 7. Production Hardening & Edge Cases */}
        <section id="hardening" className="docs-section" data-testid="docs-section-hardening">
          <div className="docs-section-eyebrow mono">07 / PRODUCTION HARDENING</div>
          <h2 className="docs-h2">Security Invariants &amp; Edge Cases</h2>
          <p className="docs-p">
            Every failure mode across serverless replays, sandbox evictions, supply-chain pins, and
            permission boundaries is tested deterministically in CI.
          </p>

          <div className="docs-hardening-grid">
            <div className="docs-hardening-card">
              <div className="docs-hardening-head">
                <span className="status-dot green" aria-hidden="true" />
                <span className="mono text-pure">Sandbox Expiration Webhooks</span>
              </div>
              <p className="docs-p-sm">
                When a sandbox lease nears eviction, <code>sandbox.session.expiring</code> invokes{' '}
                <code>handleSandboxExpiringWebhook</code>, flushes git <code>branch</code>,{' '}
                <code>commitSha</code>, and unified diff alongside Droid&apos;s{' '}
                <code>sessionId</code> to durable storage, and allows clean cold resume later.
              </p>
            </div>

            <div className="docs-hardening-card">
              <div className="docs-hardening-head">
                <span className="status-dot green" aria-hidden="true" />
                <span className="mono text-pure">Idempotent Workflow Replay</span>
              </div>
              <p className="docs-p-sm">
                <code>computeWorkflowStepKey(sessionId, callId)</code> keys every persisted
                checkpoint. Replaying a completed step returns the cached{' '}
                <code>replayedCompletedResult: true</code> output without duplicating git commits
                or opening duplicate PRs.
              </p>
            </div>

            <div className="docs-hardening-card">
              <div className="docs-hardening-head">
                <span className="status-dot green" aria-hidden="true" />
                <span className="mono text-pure">Secret-Free Snapshots</span>
              </div>
              <p className="docs-p-sm">
                <code>validateNoBakedSecrets</code> and <code>assertNoSnapshotSecrets</code> scan
                every bootstrap file, command, and env var for API keys, bearer tokens, or
                secret-like names, throwing <code>DroidBootstrapSecurityError</code> before a
                snapshot can be created.
              </p>
            </div>

            <div className="docs-hardening-card">
              <div className="docs-hardening-head">
                <span className="status-dot green" aria-hidden="true" />
                <span className="mono text-pure">SHA-256 Binary Verification</span>
              </div>
              <p className="docs-p-sm">
                Bootstrap pins a strict semver release, sets{' '}
                <code>FACTORY_DROID_AUTO_UPDATE_ENABLED=false</code>, and verifies the 64-character
                hex SHA-256 digest of <code>~/.local/bin/droid</code> before executing any task.
              </p>
            </div>

            <div className="docs-hardening-card">
              <div className="docs-hardening-head">
                <span className="status-dot green" aria-hidden="true" />
                <span className="mono text-pure">Token &amp; Wall-Clock Guardrails</span>
              </div>
              <p className="docs-p-sm">
                Both <code>budgetCapUsd</code> and <code>wallClockTimeoutMs</code> interrupt
                runaway turns cleanly, capturing any partial git diff and recording{' '}
                <code>DroidGuardrailAbortMetadata</code> on the active OTel span.
              </p>
            </div>

            <div className="docs-hardening-card">
              <div className="docs-hardening-head">
                <span className="status-dot green" aria-hidden="true" />
                <span className="mono text-pure">Factory Permission Rules</span>
              </div>
              <p className="docs-p-sm">
                <code>assertFactoryProjectRulesPreserved</code> ensures <code>AGENTS.md</code>,{' '}
                <code>.factory/skills</code>, and repository custom droids are never stripped,
                while <code>enforceAutonomyCeiling</code> blocks any elevation above{' '}
                <code>maxAutonomyCeiling</code>.
              </p>
            </div>
          </div>
        </section>
      </article>
    </div>
  );
}
