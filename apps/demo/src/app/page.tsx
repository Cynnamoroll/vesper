import Link from 'next/link';
import { ArchitectureDiagram } from '@/components/ArchitectureDiagram';
import { PackageShowcase } from '@/components/PackageShowcase';
import { SystemDiagrams } from '@/components/SystemDiagrams';

const HOW_IT_WORKS_CARDS = [
  {
    id: 'snapshot-bootstrap',
    index: '01',
    title: 'Snapshot Bootstrap & Zero Baked Secrets',
    subtitle: 'VercelSandbox.environment({ prepare }) · SHA-256 · Runtime OIDC',
    summary:
      'Snapshots pin a single Factory Droid semver, verify its 64-character SHA-256 checksum, enforce explicit networkPolicy.allow hostnames with cloud metadata blocked, and reject any secret env vars at build time. VERCEL_OIDC_TOKEN is injected strictly at open(), while sandbox.session.expiring webhooks flush git state before timeout.',
    filename: 'agent/sandbox.ts',
    code: `import { createDroidSandboxEnvironment } from '@vesper/eve-extension-droid/sandbox';

export const droidEnv = createDroidSandboxEnvironment({
  droidVersion: '1.28.0',
  droidSha256: PINNED_64_HEX_SHA256,
  networkPolicyAllow: ['api.factory.ai', 'ai-gateway.vercel.sh'],
  deniedSubnets: ['169.254.169.254/32'],
});
// Runtime open(): VERCEL_OIDC_TOKEN injected per execution; zero snapshot keys`,
  },
  {
    id: 'harness-otel',
    index: '02',
    title: 'HarnessV2 Stream & OTel Span Translation',
    subtitle: '@vesper/harness-droid · DroidEventMapper · Vercel Agent Runs',
    summary:
      'Every @factory/droid-sdk/node JSON-RPC frame (thinking, assistant text, tool_use, tool_result, completion) is translated into standard AI SDK HarnessV2StreamPart chunks while exporting structured parent-child OpenTelemetry spans for 100%-sampled Vercel Agent Runs waterfalls.',
    filename: 'otel-span-tree.json',
    code: `{
  "span": "vesper.droid.turn",
  "attributes": { "droid.session_id": "droid_8a1f", "droid.autonomy": "low" },
  "children": [
    { "span": "vesper.droid.tool.Read", "status": "OK", "durationMs": 42 },
    { "span": "vesper.droid.tool.Edit", "status": "OK", "durationMs": 118 },
    { "span": "vesper.droid.tool.Bash", "approval": "ProceedOnce" }
  ]
}`,
  },
  {
    id: 'approval-bridge',
    index: '03',
    title: 'Durable Approval Bridge & Factory Safety Invariants',
    subtitle: 'ToolConfirmationOutcome · eve/tools/approval · maxAutonomyCeiling',
    summary:
      'DroidApprovalBridge maps Factory ToolConfirmationOutcome prompts onto eve/tools/approval policies (auto(), always(), once()), checkpoints pending state under computeWorkflowStepKey, preserves AGENTS.md and .factory/skills untouched, and throws AutonomyCeilingError on any attempt to silently exceed maxAutonomyCeiling.',
    filename: 'approval-bridge.ts',
    code: `const outcome = mapEveApprovalToDroidOutcome(
  { approved: decision.approved, requestedOutcome: ToolConfirmationOutcome.ProceedOnce },
  config.maxAutonomyCeiling, // refuses silent elevation past repo ceiling
);
const checkpoint = await checkpointStore.get(computeWorkflowStepKey(sessionId, callId));
const session = await factory.resumeSession(checkpoint.droidSessionId, { permissionHandler });`,
  },
  {
    id: 'preview-self-heal',
    index: '04',
    title: 'Preview-Deployment Self-Healing Recipe',
    subtitle: 'HMAC deployment.error · GET /v3/deployments/{id}/events · HITL Gate',
    summary:
      'Vercel Account Webhooks deliver deployment.error events signed with x-vercel-signature. Vesper verifies the HMAC in constant time, queries Vercel deployment events to summarize failing build/runtime diagnostics, starts a durable droid_run fix session, and pauses on an approval card before applying or pushing any commit.',
    filename: 'POST /api/webhooks/vercel-deployment',
    code: `// 1. Constant-time verify x-vercel-signature (VERCEL_WEBHOOK_SECRET)
// 2. GET https://api.vercel.com/v3/deployments/{id}/events?teamId=...
// 3. Summarize stderr/build errors -> launch durable droid_run workflow
{
  "action": "started_preview_self_heal",
  "deploymentId": "dpl_9f41c8a2",
  "status": "paused_approval",
  "gate": "git push origin vesper/fix-dpl_9f41c8a2"
}`,
  },
] as const;

const GAP_MATRIX = [
  {
    capability: 'AI SDK HarnessV2 Adapter',
    gap: 'No official Factory Droid HarnessV2 implementation',
    native: '@vesper/harness-droid streaming, resume, and autonomy ceilings',
    status: 'Verified',
  },
  {
    capability: 'Durable Pause & Resume',
    gap: 'Ephemeral CLI sessions lose state across serverless restarts',
    native: 'Pluggable DroidCheckpointStore (local file ref; shared DB/KV in prod) + @workflow/world-vercel',
    status: 'Verified',
  },
  {
    capability: 'Multiplayer HITL Approvals & Chat',
    gap: 'Single-terminal confirmation with no Slack, GitHub, or Web bridge',
    native: 'Vercel Chat SDK (chat + Slack/GitHub adapters) + ToolConfirmationOutcome cards',
    status: 'Verified',
  },
  {
    capability: 'Vercel Queues Burst Decoupling',
    gap: 'Direct webhook fan-in risks duplicate runs or timeout spikes under bursts',
    native: '@vercel/queue enqueueDroidRun + handleCallback keyed by stepKey idempotencyKey',
    status: 'Verified',
  },
  {
    capability: 'Factory Workstreams Bidirectional Handoff',
    gap: 'Multi-agent Factory Workstreams isolated from durable eve HITL approvals',
    native: 'workstream_handoff wrapping createWorkstream, listWorkstreams & listHomeWorkstreams',
    status: 'Verified',
  },
  {
    capability: 'Snapshot Vercel Sandboxes',
    gap: 'Manual Docker images or VMs with long-lived baked credentials',
    native: 'Pinned Droid SHA-256 bootstrap + networkPolicy.allow + runtime OIDC',
    status: 'Verified',
  },
  {
    capability: 'Vercel Agent Runs OTel Traces',
    gap: 'Opaque subprocess stdout disconnected from request trace waterfalls',
    native: 'Structured vesper.droid.turn & vesper.droid.tool.* spans with traceId',
    status: 'Verified',
  },
  {
    capability: 'Preview Deployment Self-Healing',
    gap: 'Manual build log triage when preview deployments fail',
    native: 'HMAC deployment.error webhook fetches build events & starts fix run',
    status: 'Verified',
  },
  {
    capability: 'Regression Evals (eve eval)',
    gap: 'Ad-hoc prompt checks with no durable approval or autonomy assertions',
    native: 'Built-in eve eval fixtures verifying ceiling bounds & resume idempotency',
    status: 'Verified',
  },
] as const;

const SECURITY_CHECKLIST = [
  {
    title: 'VERCEL_OIDC_TOKEN',
    description:
      'Short-lived federated credentials injected strictly at execution time. Zero long-lived keys baked into snapshots.',
  },
  {
    title: 'SHA-256 Pinned Binary',
    description:
      'Every Vercel Sandbox snapshot verifies a 64-char Droid checksum with auto-updates disabled and strict egress allowlists.',
  },
  {
    title: '100% Agent Runs Tracing',
    description:
      'Full OpenTelemetry sampling on /eve/v1 and /.well-known/workflow propagating traceId from webhook to PR.',
  },
] as const;

const DEPLOY_VERCEL_URL =
  'https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2FCynnamoroll%2Fvesper&project-name=vesper-droid&repository-name=vesper-droid&env=VERCEL_WEBHOOK_SECRET,FACTORY_API_KEY';

export default function HomePage() {
  return (
    <div className="frame">
      <section className="grid-section hero-section">
        <span className="crosshair-tl" aria-hidden="true" />
        <span className="crosshair-tr" aria-hidden="true" />

        <div className="hero-inner">
          <div className="hero-eyebrow">
            VESPER · FACTORY DROID FOR VERCEL EVE 1.0
          </div>

          <h1 className="hero-title">
            Factory Droid for Vercel eve
            <br />
            &amp; AI SDK Harnesses.
          </h1>

          <p className="hero-lead">
            Run autonomous Factory Droid sessions inside durable Vercel workflows, snapshot-backed
            Vercel Sandboxes, and multiplayer approval threads with full Agent Runs OpenTelemetry
            visibility and zero Dockerfiles.
          </p>

          <div className="hero-actions">
            <Link href="/demo" className="btn btn-primary" data-testid="cta-workbench">
              Open Workbench
            </Link>
            <Link href="/docs" className="btn btn-secondary" data-testid="cta-docs">
              Read Docs
            </Link>
            <a href="#self-host" className="btn btn-ghost" data-testid="cta-self-host">
              Self-Host on Vercel
            </a>
          </div>
        </div>
      </section>

      <div className="stat-strip">
        <span className="crosshair-tl" aria-hidden="true" />
        <span className="crosshair-tr" aria-hidden="true" />
        <div className="stat-cell">
          <span className="stat-label">Harness Runtime</span>
          <span className="stat-value">AI SDK HarnessV2</span>
        </div>
        <div className="stat-cell">
          <span className="stat-label">Durable Workflows</span>
          <span className="stat-value">eve 1.0 + World Vercel</span>
        </div>
        <div className="stat-cell">
          <span className="stat-label">Sandbox Security</span>
          <span className="stat-value">SHA-256 · Zero Baked Keys</span>
        </div>
        <div className="stat-cell">
          <span className="stat-label">Observability</span>
          <span className="stat-value">OTel Agent Runs 100%</span>
        </div>
      </div>

      <section id="why-vesper" className="grid-section" data-testid="why-vesper-section">
        <span className="crosshair-tl" aria-hidden="true" />
        <span className="crosshair-tr" aria-hidden="true" />

        <div className="section-header">
          <span className="eyebrow">01 / Why Vesper Exists</span>
          <h2 className="section-title">Bridging Factory Droid and Vercel eve</h2>
          <p className="section-subtitle">
            Factory Droid owns the coding harness. Vercel <code>eve 1.0</code> owns durable cloud
            workflows, multiplayer channels, and Agent Runs tracing. Vesper connects the two
            without replacing either stack.
          </p>
        </div>

        <div className="why-grid">
          <div className="why-col" data-testid="why-col-factory">
            <div className="why-col-head mono">
              <span>01</span>
              <span>FACTORY DROID</span>
            </div>
            <h3 className="why-col-title">What Factory Droid Brings</h3>
            <p className="why-col-lead">
              The repository-aware coding harness and agent SDK built for autonomous software
              engineering.
            </p>
            <ul className="why-list">
              <li>
                <code>@factory/droid-sdk/node</code> streaming session runtime and{' '}
                <code>resumeSession()</code>
              </li>
              <li>
                Repository-native <code>AGENTS.md</code>, <code>.factory/skills</code>, and custom
                droids
              </li>
              <li>
                Structured <code>ToolConfirmationOutcome</code> permission gates
              </li>
              <li>Native Sign in with Vercel for AI Gateway model access</li>
            </ul>
          </div>

          <div className="why-col" data-testid="why-col-eve">
            <div className="why-col-head mono">
              <span>02</span>
              <span>VERCEL EVE 1.0</span>
            </div>
            <h3 className="why-col-title">What Vercel eve Brings</h3>
            <p className="why-col-lead">
              Serverless durable workflow orchestration, sandbox isolation, and multiplayer
              observability.
            </p>
            <ul className="why-list">
              <li>
                Durable workflows (<code>turn.paused</code> surviving restarts for hours or days)
              </li>
              <li>Multiplayer channel ingress across Slack, GitHub, Linear, and Web</li>
              <li>
                Snapshot-backed <code>VercelSandbox</code> with runtime <code>VERCEL_OIDC_TOKEN</code>
              </li>
              <li>100%-sampled Vercel Agent Runs OpenTelemetry trace waterfalls</li>
            </ul>
          </div>

          <div className="why-col why-col-highlight" data-testid="why-col-gap">
            <div className="why-col-head mono">
              <span>03</span>
              <span>THE GAP VESPER SOLVES</span>
            </div>
            <h3 className="why-col-title">Three Missing Runtime Bridges</h3>
            <p className="why-col-lead">
              Without Vesper, running Factory Droid inside Vercel <code>eve</code> hits three
              structural walls:
            </p>
            <ol className="why-gap-list">
              <li>
                <strong>Missing HarnessV2 adapter:</strong> AI SDK <code>HarnessV2</code> ships
                adapters for Claude Code, Codex, OpenCode, Pi, Cursor, Copilot, and Grok Build, but
                Factory Droid is missing.
              </li>
              <li>
                <strong>Opaque black-box execution:</strong> External harnesses in <code>eve</code>{' '}
                today emit zero streaming tool-call feedback and zero child OpenTelemetry spans in
                Vercel Agent Runs.
              </li>
              <li>
                <strong>No durable approval or sandbox bootstrap:</strong> Self-hosted Vercel teams
                have no bridge mapping <code>ToolConfirmationOutcome</code> onto{' '}
                <code>eve/tools/approval</code>, and no SHA-256 pinned <code>VercelSandbox</code>{' '}
                bootstrap with <code>sandbox.session.expiring</code> checkpoints.
              </li>
            </ol>
          </div>
        </div>

        <div className="why-additive-bar" data-testid="why-additive-bar">
          <span className="status-dot green" aria-hidden="true" />
          <span className="mono why-additive-label">STRICTLY ADDITIVE</span>
          <span className="why-additive-text">
            Vesper wraps Factory&apos;s official SDK and Vercel&apos;s official primitives without
            replacing Factory CLI, Factory App, Factory Environments, or re-implementing Vercel AI
            Gateway.
          </span>
        </div>
      </section>

      <section id="architecture" className="grid-section">
        <span className="crosshair-tl" aria-hidden="true" />
        <span className="crosshair-tr" aria-hidden="true" />

        <div className="section-header">
          <span className="eyebrow">02 / Architecture &amp; Diagrams</span>
          <h2 className="section-title">End-to-End Durable Execution Architecture</h2>
          <p className="section-subtitle">
            Switch between the system topology, 5-lifeline pause-and-resume sequence, and ecosystem
            boundary schematics, then inspect runtime invariants across every pipeline stage.
          </p>
        </div>

        <SystemDiagrams />

        <div className="stage-inspector-block">
          <div className="stage-inspector-label mono">
            INTERACTIVE STAGE INSPECTOR · SELECT ANY BOUNDARY TO VIEW SIGNATURE &amp; INVARIANTS
          </div>
          <ArchitectureDiagram />
        </div>
      </section>

      <section id="how-it-works" className="grid-section" data-testid="how-it-works-section">
        <span className="crosshair-tl" aria-hidden="true" />
        <span className="crosshair-tr" aria-hidden="true" />

        <div className="section-header">
          <span className="eyebrow">03 / How It Works</span>
          <h2 className="section-title">Four-Part Runtime Breakdown</h2>
          <p className="section-subtitle">
            Exact mechanics behind snapshot bootstrapping, OpenTelemetry span translation, durable
            human-in-the-loop checkpoints, and preview-deployment self-healing.
          </p>
        </div>

        <div className="how-grid">
          {HOW_IT_WORKS_CARDS.map((card) => (
            <article
              key={card.id}
              className="how-card"
              data-testid={`how-card-${card.id}`}
            >
              <span className="how-corner-tl" aria-hidden="true" />
              <span className="how-corner-tr" aria-hidden="true" />
              <div className="how-card-head">
                <span className="how-card-num mono">{card.index}</span>
                <span className="how-card-sub mono">{card.subtitle}</span>
              </div>
              <h3 className="how-card-title">{card.title}</h3>
              <p className="how-card-summary">{card.summary}</p>
              <div className="how-code-box">
                <div className="how-code-head mono">
                  <span>{card.filename}</span>
                </div>
                <pre className="how-code-pre">
                  <code>{card.code}</code>
                </pre>
              </div>
            </article>
          ))}
        </div>
      </section>

      <section id="gap-matrix" className="grid-section">
        <span className="crosshair-tl" aria-hidden="true" />
        <span className="crosshair-tr" aria-hidden="true" />

        <div className="section-header">
          <span className="eyebrow">04 / Capabilities</span>
          <h2 className="section-title">Ecosystem Gap Matrix</h2>
          <p className="section-subtitle">
            Each Factory Droid runtime capability mapped directly onto published Vercel eve 1.0, AI
            SDK HarnessV2, and Vercel Sandbox primitives.
          </p>
        </div>

        <div className="matrix-wrap" data-testid="gap-matrix-table">
          <table className="matrix-table">
            <thead>
              <tr>
                <th>Factory Primitive</th>
                <th>Runtime Gap</th>
                <th>Native Vercel Primitive</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              {GAP_MATRIX.map((row) => (
                <tr key={row.capability}>
                  <td style={{ fontWeight: 500, color: 'var(--text-pure)' }}>{row.capability}</td>
                  <td style={{ color: 'var(--text-secondary)' }}>{row.gap}</td>
                  <td className="mono" style={{ fontSize: '12px', color: 'var(--text-tertiary)' }}>
                    {row.native}
                  </td>
                  <td>
                    <span className="matrix-status">
                      <span className="status-dot green" aria-hidden="true" />
                      {row.status}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section id="packages" className="grid-section">
        <span className="crosshair-tl" aria-hidden="true" />
        <span className="crosshair-tr" aria-hidden="true" />

        <div className="section-header">
          <span className="eyebrow">05 / Packages</span>
          <h2 className="section-title">Four Focused TypeScript Packages</h2>
          <p className="section-subtitle">
            Adopt only the layer your team needs: drop the HarnessV2 adapter into Next.js, mount the
            full eve 1.0 extension, or sync run status back to Factory sessions.
          </p>
        </div>
        <PackageShowcase />
      </section>

      <section id="self-host" className="grid-section">
        <span className="crosshair-tl" aria-hidden="true" />
        <span className="crosshair-tr" aria-hidden="true" />

        <div className="section-header">
          <span className="eyebrow">06 / Self-Host</span>
          <h2 className="section-title">Self-Host on Your Vercel Team</h2>
          <p className="section-subtitle">
            No Dockerfiles, no Kubernetes clusters, and no custom ingress servers. Run Vesper
            natively on your company&apos;s Vercel project with OIDC token federation.
          </p>
        </div>

        <div className="self-host-grid">
          <div>
            <div className="self-host-actions">
              <a
                href={DEPLOY_VERCEL_URL}
                target="_blank"
                rel="noreferrer"
                className="btn btn-primary"
                data-testid="deploy-vercel-btn"
              >
                ▲ Deploy with Vercel
              </a>
              <Link href="/docs#self-hosting" className="btn btn-secondary">
                Self-Hosting Docs
              </Link>
              <Link href="/demo" className="btn btn-ghost">
                Open Workbench
              </Link>
            </div>

            <div className="code-frame">
              <div className="code-frame-head">
                <span style={{ color: 'var(--text-secondary)' }}>terminal</span>
                <span style={{ color: 'var(--text-muted)' }}>eve 1.0 CLI</span>
              </div>
              <pre className="code-pre">
                <code>{`# 1. Link repository to your Vercel team
npx eve link

# 2. Verify OIDC precedence & webhook secret entropy
npm run setup:self-host -- --check

# 3. Enable 100% Agent Runs tracing & deploy
vercel traces config --sample-rate 1.0 --route /eve/v1 --route /.well-known/workflow
npx eve deploy`}</code>
              </pre>
            </div>
          </div>

          <div className="checklist-panel">
            <div className="checklist-header">
              <span>Security &amp; OIDC Checklist</span>
              <span className="meta-inline">
                <span className="status-dot green" aria-hidden="true" />
                Verified
              </span>
            </div>
            {SECURITY_CHECKLIST.map((item) => (
              <div key={item.title} className="checklist-row">
                <div className="checklist-key">
                  <span className="status-dot green" aria-hidden="true" />
                  <span>{item.title}</span>
                </div>
                <p className="checklist-desc">{item.description}</p>
              </div>
            ))}
          </div>
        </div>
      </section>
    </div>
  );
}
