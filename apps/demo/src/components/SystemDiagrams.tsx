'use client';

import { useState } from 'react';

export type DiagramTabId = 'topology' | 'sequence' | 'boundaries';

interface DiagramTab {
  readonly id: DiagramTabId;
  readonly index: string;
  readonly label: string;
  readonly caption: string;
  readonly figure: string;
}

const DIAGRAM_TABS: ReadonlyArray<DiagramTab> = [
  {
    id: 'topology',
    index: 'FIG 01',
    label: 'System Topology',
    figure: 'End-to-End Execution Topology',
    caption:
      'Multiplayer channel ingress routed through durable eve 1.0 workflows, @vesper/harness-droid, SHA-256 VercelSandbox snapshots, Factory Droid, and 100%-sampled Agent Runs OTel.',
  },
  {
    id: 'sequence',
    index: 'FIG 02',
    label: 'Pause & Resume Sequence',
    figure: 'Durable HITL Pause-and-Resume Swimlanes',
    caption:
      '8-step durable checkpoint lifecycle across 5 lifelines: zero idle sandbox compute during human approval pauses and exact-once resume via idempotent stepKey.',
  },
  {
    id: 'boundaries',
    index: 'FIG 03',
    label: 'Ecosystem Boundaries',
    figure: 'Zero-Overlap Runtime Separation',
    caption:
      'Strict separation of concerns between factory-external-acp (local CLIs), swarm-mcp (Droid-to-Droid), and Vesper (Vercel eve / HarnessV2 durable cloud runtime).',
  },
];

function TopologyDiagramSvg() {
  return (
    <svg
      viewBox="0 0 1120 496"
      width="100%"
      className="diagram-svg"
      role="img"
      aria-label="Vesper end-to-end monochrome system topology diagram"
      data-testid="svg-system-topology"
    >
      <defs>
        <pattern id="vesper-grid-topo" width="24" height="24" patternUnits="userSpaceOnUse">
          <path
            d="M 24 0 L 0 0 0 24"
            fill="none"
            stroke="rgba(255,255,255,0.032)"
            strokeWidth="1"
          />
        </pattern>
        <marker
          id="arrow-mono"
          viewBox="0 0 8 8"
          refX="7"
          refY="4"
          markerWidth="6"
          markerHeight="6"
          orient="auto-start-reverse"
        >
          <path d="M 0 1 L 7 4 L 0 7 z" fill="rgba(255,255,255,0.52)" />
        </marker>
        <marker
          id="arrow-dim"
          viewBox="0 0 8 8"
          refX="7"
          refY="4"
          markerWidth="6"
          markerHeight="6"
          orient="auto-start-reverse"
        >
          <path d="M 0 1 L 7 4 L 0 7 z" fill="rgba(255,255,255,0.32)" />
        </marker>
      </defs>

      <rect x="0" y="0" width="1120" height="496" fill="#030303" />
      <rect x="0" y="0" width="1120" height="496" fill="url(#vesper-grid-topo)" />

      {/* Zone Headers */}
      <text x="20" y="28" className="svg-zone-label">
        01 / MULTIPLAYER INGRESS
      </text>
      <text x="244" y="28" className="svg-zone-label">
        02 / DURABLE EXECUTION PIPELINE (VERCEL + FACTORY)
      </text>
      <text x="812" y="28" className="svg-zone-label">
        03 / TELEMETRY &amp; ECOSYSTEM
      </text>

      {/* Outer column guide hairlines */}
      <line x1="224" y1="16" x2="224" y2="480" stroke="rgba(255,255,255,0.08)" strokeDasharray="3 4" />
      <line x1="792" y1="16" x2="792" y2="480" stroke="rgba(255,255,255,0.08)" strokeDasharray="3 4" />

      {/* LEFT COLUMN: Multiplayer Channels */}
      <g transform="translate(20, 48)" data-svg-card="channels">
        <rect
          x="0"
          y="0"
          width="184"
          height="420"
          rx="4"
          fill="#090909"
          stroke="rgba(255,255,255,0.14)"
        />
        <text x="14" y="24" className="svg-node-title">
          Multiplayer Channels
        </text>
        <text x="14" y="42" className="svg-node-sub">
          eve/channels ingress
        </text>
        <line x1="0" y1="56" x2="184" y2="56" stroke="rgba(255,255,255,0.08)" />

        {[
          { y: 74, name: 'Slack Threads', detail: 'HITL cards + steering' },
          { y: 158, name: 'GitHub PRs', detail: 'Checks + diff reviews' },
          { y: 242, name: 'Linear Issues', detail: 'Task dispatch hooks' },
          { y: 326, name: 'Web Workbench', detail: '/demo live stream' },
        ].map((ch) => (
          <g key={ch.name} transform={`translate(12, ${ch.y})`} data-svg-card={`ch-${ch.name}`}>
            <rect
              x="0"
              y="0"
              width="160"
              height="68"
              rx="3"
              fill="#000000"
              stroke="rgba(255,255,255,0.12)"
            />
            <circle cx="14" cy="24" r="2.5" fill="#ffffff" fillOpacity="0.82" />
            <text x="24" y="28" className="svg-item-title">
              {ch.name}
            </text>
            <text x="14" y="50" className="svg-item-sub">
              {ch.detail}
            </text>
          </g>
        ))}
      </g>

      {/* Connector: Channels -> eve 1.0 Runtime */}
      <path
        d="M 204 138 L 244 138"
        fill="none"
        stroke="rgba(255,255,255,0.38)"
        strokeWidth="1.2"
        markerEnd="url(#arrow-mono)"
      />
      <circle r="2.4" fill="#ffffff" className="svg-pulse-dot">
        <animateMotion dur="2.6s" repeatCount="indefinite" path="M 204 138 L 244 138" />
      </circle>

      {/* CENTER PIPELINE (4 stages in spacious 2x2 architectural flow) */}
      {/* Stage A: eve 1.0 Runtime */}
      <g transform="translate(244, 48)" data-svg-card="stage-a">
        <rect
          x="0"
          y="0"
          width="252"
          height="182"
          rx="4"
          fill="#0a0a0a"
          stroke="rgba(255,255,255,0.22)"
        />
        <text x="14" y="22" className="svg-badge">
          STAGE A · WORKFLOW HOST
        </text>
        <text x="14" y="42" className="svg-node-title">
          eve 1.0 Runtime
        </text>
        <line x1="0" y1="54" x2="252" y2="54" stroke="rgba(255,255,255,0.08)" />
        <text x="14" y="78" className="svg-code-line">
          · defineExtension(config)
        </text>
        <text x="14" y="100" className="svg-code-line">
          · defineWorkflowTool(&quot;droid_run&quot;)
        </text>
        <text x="14" y="122" className="svg-code-line">
          · eve/tools/approval (auto|once)
        </text>
        <text x="14" y="144" className="svg-code-line">
          · @workflow/world-vercel
        </text>
        <text x="14" y="168" className="svg-node-sub">
          Idempotent stepKey checkpoints
        </text>
      </g>

      {/* Connector: eve 1.0 -> @vesper/harness-droid */}
      <path
        d="M 496 138 L 528 138"
        fill="none"
        stroke="rgba(255,255,255,0.44)"
        strokeWidth="1.2"
        markerEnd="url(#arrow-mono)"
      />
      <circle r="2.4" fill="#ffffff" className="svg-pulse-dot">
        <animateMotion dur="2.1s" repeatCount="indefinite" path="M 496 138 L 528 138" />
      </circle>

      {/* Stage B: @vesper/harness-droid */}
      <g transform="translate(528, 48)" data-svg-card="stage-b">
        <rect
          x="0"
          y="0"
          width="244"
          height="182"
          rx="4"
          fill="#0a0a0a"
          stroke="#ffffff"
          strokeOpacity="0.48"
        />
        <text x="14" y="22" className="svg-badge-bright">
          STAGE B · HARNESSV2
        </text>
        <text x="14" y="42" className="svg-node-title">
          @vesper/harness-droid
        </text>
        <line x1="0" y1="54" x2="244" y2="54" stroke="rgba(255,255,255,0.12)" />
        <text x="14" y="78" className="svg-code-line">
          · HarnessV2 Adapter
        </text>
        <text x="14" y="100" className="svg-code-line">
          · DroidEventMapper (OTel)
        </text>
        <text x="14" y="122" className="svg-code-line">
          · DroidApprovalBridge
        </text>
        <text x="14" y="144" className="svg-code-line">
          · maxAutonomyCeiling guard
        </text>
        <text x="14" y="168" className="svg-node-sub">
          JSON-RPC → HarnessV2StreamPart
        </text>
      </g>

      {/* Orthogonal connector: Stage B -> Stage C (dedicated corridor at y=252) */}
      <path
        d="M 650 230 L 650 252 L 370 252 L 370 286"
        fill="none"
        stroke="rgba(255,255,255,0.44)"
        strokeWidth="1.2"
        markerEnd="url(#arrow-mono)"
      />
      <circle r="2.4" fill="#ffffff" className="svg-pulse-dot">
        <animateMotion
          dur="3.4s"
          repeatCount="indefinite"
          path="M 650 230 L 650 252 L 370 252 L 370 286"
        />
      </circle>

      {/* Stage C: VercelSandbox Snapshot */}
      <g transform="translate(244, 286)" data-svg-card="stage-c">
        <rect
          x="0"
          y="0"
          width="252"
          height="182"
          rx="4"
          fill="#0a0a0a"
          stroke="rgba(255,255,255,0.22)"
        />
        <text x="14" y="22" className="svg-badge">
          STAGE C · ISOLATED SANDBOX
        </text>
        <text x="14" y="42" className="svg-node-title">
          VercelSandbox Snapshot
        </text>
        <line x1="0" y1="54" x2="252" y2="54" stroke="rgba(255,255,255,0.08)" />
        <text x="14" y="78" className="svg-code-line">
          · Pinned droid + 64-hex SHA-256
        </text>
        <text x="14" y="100" className="svg-code-line">
          · networkPolicy.allow (no *)
        </text>
        <text x="14" y="122" className="svg-code-line">
          · Runtime VERCEL_OIDC_TOKEN
        </text>
        <text x="14" y="144" className="svg-code-line">
          · Zero snapshot-baked secrets
        </text>
        <text x="14" y="168" className="svg-node-sub">
          AUTO_UPDATE_ENABLED=false
        </text>
      </g>

      {/* Connector: Stage C -> Stage D */}
      <path
        d="M 496 376 L 528 376"
        fill="none"
        stroke="rgba(255,255,255,0.44)"
        strokeWidth="1.2"
        markerEnd="url(#arrow-mono)"
      />
      <circle r="2.4" fill="#ffffff" className="svg-pulse-dot">
        <animateMotion dur="2.2s" repeatCount="indefinite" path="M 496 376 L 528 376" />
      </circle>

      {/* Stage D: Factory Droid Engine */}
      <g transform="translate(528, 286)" data-svg-card="stage-d">
        <rect
          x="0"
          y="0"
          width="244"
          height="182"
          rx="4"
          fill="#0a0a0a"
          stroke="rgba(255,255,255,0.22)"
        />
        <text x="14" y="22" className="svg-badge">
          STAGE D · CODING ENGINE
        </text>
        <text x="14" y="42" className="svg-node-title">
          Factory Droid Engine
        </text>
        <line x1="0" y1="54" x2="244" y2="54" stroke="rgba(255,255,255,0.08)" />
        <text x="14" y="78" className="svg-code-line">
          · @factory/droid-sdk/node
        </text>
        <text x="14" y="100" className="svg-code-line">
          · AGENTS.md preserved
        </text>
        <text x="14" y="122" className="svg-code-line">
          · .factory/skills untouched
        </text>
        <text x="14" y="144" className="svg-code-line">
          · resumeSession(sessionId)
        </text>
        <text x="14" y="168" className="svg-node-sub">
          Git diff + commitSha capture
        </text>
      </g>

      {/* RIGHT COLUMN CONNECTORS */}
      {/* Stage B -> Agent Runs OTel */}
      <path
        d="M 772 96 L 812 96"
        fill="none"
        stroke="rgba(255,255,255,0.4)"
        strokeWidth="1.2"
        markerEnd="url(#arrow-mono)"
      />
      <circle r="2.2" fill="#ffffff" className="svg-pulse-dot">
        <animateMotion dur="2.4s" repeatCount="indefinite" path="M 772 96 L 812 96" />
      </circle>

      {/* Stage D -> Vercel AI Gateway */}
      <path
        d="M 772 332 L 784 332 L 784 202 L 812 202"
        fill="none"
        stroke="rgba(255,255,255,0.3)"
        strokeWidth="1.1"
        markerEnd="url(#arrow-dim)"
      />

      {/* Account Webhooks -> eve 1.0 (dedicated corridor at y=268, never crossing Stage B->C) */}
      <path
        d="M 812 310 L 798 310 L 798 268 L 284 268 L 284 230"
        fill="none"
        stroke="rgba(255,255,255,0.24)"
        strokeWidth="1"
        strokeDasharray="4 4"
        markerEnd="url(#arrow-dim)"
      />

      {/* Stage D -> Optional Swarm Status Bridge */}
      <path
        d="M 772 422 L 812 422"
        fill="none"
        stroke="rgba(255,255,255,0.24)"
        strokeWidth="1"
        strokeDasharray="3 3"
        markerEnd="url(#arrow-dim)"
      />

      {/* Right Box 1: Vercel Agent Runs OTel */}
      <g transform="translate(812, 48)" data-svg-card="right-otel">
        <rect
          x="0"
          y="0"
          width="288"
          height="94"
          rx="4"
          fill="#090909"
          stroke="rgba(255,255,255,0.18)"
        />
        <circle cx="16" cy="22" r="3" fill="#22c55e" />
        <text x="26" y="26" className="svg-item-title">
          Vercel Agent Runs OTel 100%
        </text>
        <text x="14" y="48" className="svg-code-line">
          vesper.droid.turn → droid.tool.*
        </text>
        <text x="14" y="68" className="svg-item-sub">
          Full sampling on /eve/v1 &amp; workflow
        </text>
        <text x="14" y="83" className="svg-item-sub">
          End-to-end traceId correlation
        </text>
      </g>

      {/* Right Box 2: Vercel AI Gateway */}
      <g transform="translate(812, 156)" data-svg-card="right-gateway">
        <rect
          x="0"
          y="0"
          width="288"
          height="90"
          rx="4"
          fill="#090909"
          stroke="rgba(255,255,255,0.14)"
        />
        <text x="14" y="25" className="svg-item-title">
          Vercel AI Gateway
        </text>
        <text x="14" y="47" className="svg-code-line">
          ai-gateway.vercel.sh (OIDC)
        </text>
        <text x="14" y="69" className="svg-item-sub">
          Model routing, cost caps &amp; failover
        </text>
      </g>

      {/* Right Box 3: Account Webhooks */}
      <g transform="translate(812, 260)" data-svg-card="right-webhooks">
        <rect
          x="0"
          y="0"
          width="288"
          height="98"
          rx="4"
          fill="#090909"
          stroke="rgba(255,255,255,0.14)"
        />
        <text x="14" y="24" className="svg-item-title">
          Account Webhooks (HMAC)
        </text>
        <text x="14" y="45" className="svg-code-line">
          · deployment.error
        </text>
        <text x="14" y="63" className="svg-code-line">
          · sandbox.session.expiring
        </text>
        <text x="14" y="84" className="svg-item-sub">
          Self-healing previews &amp; checkpoints
        </text>
      </g>

      {/* Right Box 4: Optional Ecosystem Integrations */}
      <g transform="translate(812, 372)" data-svg-card="right-optional">
        <rect
          x="0"
          y="0"
          width="288"
          height="96"
          rx="4"
          fill="#060606"
          stroke="rgba(255,255,255,0.14)"
          strokeDasharray="4 3"
        />
        <text x="14" y="21" className="svg-badge">
          OPTIONAL · ZERO INGRESS
        </text>
        <text x="14" y="41" className="svg-item-title">
          @vesper/swarm-status-bridge
        </text>
        <text x="14" y="61" className="svg-code-line">
          [external=eve runId=... trace=...]
        </text>
        <text x="14" y="81" className="svg-item-sub">
          + /handoff-to-eve Factory skill
        </text>
      </g>
    </svg>
  );
}

function SequenceDiagramSvg() {
  const lanes = [
    { x: 152, title: 'Developer / Channel', sub: 'Slack · GitHub · Web' },
    { x: 364, title: 'eve Workflow', sub: '@workflow/world-vercel' },
    { x: 576, title: '@vesper/harness-droid', sub: 'Bridge · EventMapper' },
    { x: 788, title: 'VercelSandbox + Droid', sub: 'SHA-256 · SDK/node' },
    { x: 1000, title: 'Agent Runs OTel', sub: '100% Trace Export' },
  ];

  const steps: ReadonlyArray<{
    readonly num: string;
    readonly y: number;
    readonly from: number;
    readonly to: number;
    readonly label: string;
    readonly detail: string;
    readonly boxWidth: number;
    readonly dashed?: boolean;
    readonly highlight?: boolean;
  }> = [
    {
      num: '01',
      y: 118,
      from: 152,
      to: 364,
      label: 'Assign task / webhook',
      detail: 'HMAC verified · stepKey derived',
      boxWidth: 186,
    },
    {
      num: '02',
      y: 174,
      from: 364,
      to: 788,
      label: 'Open snapshot & createSession()',
      detail: 'Runtime VERCEL_OIDC_TOKEN · networkPolicy.allow',
      boxWidth: 270,
    },
    {
      num: '03',
      y: 230,
      from: 788,
      to: 1000,
      label: 'Emit vesper.droid.tool.*',
      detail: 'Mapped via EventMapper',
      boxWidth: 184,
      dashed: true,
    },
    {
      num: '04',
      y: 286,
      from: 788,
      to: 364,
      label: 'Sensitive action (git push / migration)',
      detail: 'ToolConfirmationOutcome → eve/tools/approval',
      boxWidth: 296,
      highlight: true,
    },
    {
      num: '05',
      y: 342,
      from: 576,
      to: 364,
      label: 'turn.paused checkpoint',
      detail: 'State persisted · compute freed',
      boxWidth: 184,
      dashed: true,
      highlight: true,
    },
    {
      num: '06',
      y: 446,
      from: 152,
      to: 364,
      label: 'Human approves card',
      detail: 'ProceedOnce within ceiling',
      boxWidth: 184,
    },
    {
      num: '07',
      y: 502,
      from: 364,
      to: 788,
      label: 'resumeSession(sessionId) + stepKey',
      detail: 'Exact-once execution · zero duplicate commits',
      boxWidth: 296,
    },
    {
      num: '08',
      y: 558,
      from: 788,
      to: 152,
      label: 'Verified diff, token usage & traceId returned',
      detail: 'Stitched to Agent Runs waterfall & PR status envelope',
      boxWidth: 336,
      dashed: true,
    },
  ];

  return (
    <svg
      viewBox="0 0 1120 612"
      width="100%"
      className="diagram-svg"
      role="img"
      aria-label="Vesper durable pause-and-resume 8-step sequence diagram"
      data-testid="svg-pause-resume-sequence"
    >
      <defs>
        <marker
          id="seq-arrow"
          viewBox="0 0 8 8"
          refX="7"
          refY="4"
          markerWidth="6"
          markerHeight="6"
          orient="auto-start-reverse"
        >
          <path d="M 0 1 L 7 4 L 0 7 z" fill="rgba(255,255,255,0.72)" />
        </marker>
        <marker
          id="seq-arrow-dim"
          viewBox="0 0 8 8"
          refX="7"
          refY="4"
          markerWidth="6"
          markerHeight="6"
          orient="auto-start-reverse"
        >
          <path d="M 0 1 L 7 4 L 0 7 z" fill="rgba(255,255,255,0.4)" />
        </marker>
      </defs>

      <rect x="0" y="0" width="1120" height="612" fill="#030303" />

      {/* 5 Swimlane Headers + Vertical Lifelines */}
      {lanes.map((lane) => (
        <g key={lane.title} data-svg-card={`lane-${lane.title}`}>
          <rect
            x={lane.x - 92}
            y="18"
            width="184"
            height="50"
            rx="3"
            fill="#0a0a0a"
            stroke="rgba(255,255,255,0.18)"
          />
          <text x={lane.x} y="39" textAnchor="middle" className="svg-item-title">
            {lane.title}
          </text>
          <text x={lane.x} y="56" textAnchor="middle" className="svg-item-sub">
            {lane.sub}
          </text>
          <line
            x1={lane.x}
            y1="68"
            x2={lane.x}
            y2="594"
            stroke="rgba(255,255,255,0.12)"
            strokeDasharray="4 4"
          />
        </g>
      ))}

      {/* Durable Pause Horizon Band (between step 5 and step 6) */}
      <g transform="translate(20, 374)" data-svg-card="pause-horizon">
        <rect
          x="0"
          y="0"
          width="1080"
          height="38"
          rx="3"
          fill="#0b0b0b"
          stroke="rgba(255,255,255,0.2)"
          strokeDasharray="5 4"
        />
        <circle cx="18" cy="19" r="3" fill="#eab308" />
        <text x="32" y="23" className="svg-badge-bright">
          DURABLE PAUSE HORIZON · SECONDS OR DAYS LATER · ZERO IDLE COMPUTE · SURVIVES RESTARTS
        </text>
      </g>

      {/* 8 Sequence Steps */}
      {steps.map((step) => {
        const minX = Math.min(step.from, step.to);
        const maxX = Math.max(step.from, step.to);
        const midX = (minX + maxX) / 2;
        const lineStroke = step.highlight
          ? 'rgba(255,255,255,0.78)'
          : step.dashed
            ? 'rgba(255,255,255,0.42)'
            : 'rgba(255,255,255,0.6)';
        return (
          <g key={step.num}>
            {/* Step badge in dedicated left margin (x=16..44) */}
            <g data-svg-card={`step-pill-${step.num}`}>
              <rect
                x="16"
                y={step.y - 10}
                width="28"
                height="20"
                rx="2"
                fill={step.highlight ? '#ffffff' : '#0d0d0d'}
                stroke="rgba(255,255,255,0.22)"
              />
              <text
                x="30"
                y={step.y + 4}
                textAnchor="middle"
                className={step.highlight ? 'svg-step-pill-dark' : 'svg-step-pill'}
              >
                {step.num}
              </text>
            </g>

            {/* Arrow line */}
            <line
              x1={step.from}
              y1={step.y}
              x2={step.to}
              y2={step.y}
              stroke={lineStroke}
              strokeWidth={step.highlight ? '1.4' : '1.15'}
              strokeDasharray={step.dashed ? '5 4' : undefined}
              markerEnd={step.dashed ? 'url(#seq-arrow-dim)' : 'url(#seq-arrow)'}
            />

            {/* Origin anchor dot */}
            <circle cx={step.from} cy={step.y} r="3" fill={step.highlight ? '#ffffff' : '#888888'} />

            {/* Solid backdrop pill above arrow so vertical lifelines never strike through text */}
            <rect
              x={midX - step.boxWidth / 2}
              y={step.y - 25}
              width={step.boxWidth}
              height="18"
              rx="2"
              fill="#030303"
            />
            <text x={midX} y={step.y - 12} textAnchor="middle" className="svg-seq-label">
              {step.label}
            </text>

            {/* Solid backdrop below arrow for detail */}
            <rect
              x={midX - step.boxWidth / 2}
              y={step.y + 5}
              width={step.boxWidth}
              height="15"
              rx="2"
              fill="#030303"
            />
            <text x={midX} y={step.y + 16} textAnchor="middle" className="svg-seq-detail">
              {step.detail}
            </text>
          </g>
        );
      })}

      {/* Trace completion tick on Step 8 -> Agent Runs OTel */}
      <line
        x1="788"
        y1="558"
        x2="1000"
        y2="558"
        stroke="rgba(255,255,255,0.36)"
        strokeDasharray="3 4"
        markerEnd="url(#seq-arrow-dim)"
      />
      <rect x="826" y="537" width="136" height="15" rx="2" fill="#030303" />
      <text x="894" y="548" textAnchor="middle" className="svg-seq-detail">
        span.end() + traceId
      </text>
    </svg>
  );
}

function BoundariesDiagramSvg() {
  return (
    <svg
      viewBox="0 0 1120 432"
      width="100%"
      className="diagram-svg"
      role="img"
      aria-label="Vesper zero-overlap ecosystem boundary schematic"
      data-testid="svg-ecosystem-boundaries"
    >
      <defs>
        <pattern id="vesper-grid-bound" width="24" height="24" patternUnits="userSpaceOnUse">
          <path
            d="M 24 0 L 0 0 0 24"
            fill="none"
            stroke="rgba(255,255,255,0.03)"
            strokeWidth="1"
          />
        </pattern>
      </defs>

      <rect x="0" y="0" width="1120" height="432" fill="#030303" />
      <rect x="0" y="0" width="1120" height="432" fill="url(#vesper-grid-bound)" />

      {/* Header bar */}
      <text x="24" y="30" className="svg-zone-label">
        STRICT ARCHITECTURAL SEPARATION · ZERO PROTOCOL OVERLAP
      </text>

      {/* Column 1: factory-external-acp */}
      <g transform="translate(24, 48)" data-svg-card="bound-acp">
        <rect
          x="0"
          y="0"
          width="332"
          height="290"
          rx="4"
          fill="#080808"
          stroke="rgba(255,255,255,0.14)"
        />
        <text x="16" y="24" className="svg-badge">
          OUT OF SCOPE · LOCAL CLI BRIDGE
        </text>
        <text x="16" y="46" className="svg-node-title">
          factory-external-acp
        </text>
        <text x="16" y="64" className="svg-node-sub">
          Factory → Local ACP CLIs
        </text>
        <line x1="0" y1="78" x2="332" y2="78" stroke="rgba(255,255,255,0.08)" />

        <text x="16" y="102" className="svg-code-line">
          DIRECTION
        </text>
        <text x="16" y="122" className="svg-item-title">
          Factory delegates out to local tools
        </text>

        <text x="16" y="154" className="svg-code-line">
          TRANSPORT
        </text>
        <text x="16" y="172" className="svg-item-sub">
          Local stdio ACP subprocesses on dev laptop
        </text>

        <text x="16" y="204" className="svg-code-line">
          VESPER CONTRACT
        </text>
        <text x="16" y="222" className="svg-item-sub">
          Never intercepts, wraps, or replaces local
        </text>
        <text x="16" y="238" className="svg-item-sub">
          ACP harnesses or developer CLI workflows.
        </text>

        <rect
          x="16"
          y="256"
          width="300"
          height="20"
          rx="2"
          fill="#000000"
          stroke="rgba(255,255,255,0.1)"
        />
        <text x="166" y="270" textAnchor="middle" className="svg-item-sub">
          Boundary: Local Workstation Only
        </text>
      </g>

      {/* Divider 1 */}
      <line x1="376" y1="68" x2="376" y2="318" stroke="rgba(255,255,255,0.12)" strokeDasharray="3 4" />
      <rect x="362" y="176" width="28" height="22" rx="2" fill="#030303" stroke="rgba(255,255,255,0.18)" />
      <text x="376" y="191" textAnchor="middle" className="svg-code-line">
        ≠
      </text>

      {/* Column 2: swarm-mcp */}
      <g transform="translate(396, 48)" data-svg-card="bound-swarm">
        <rect
          x="0"
          y="0"
          width="328"
          height="290"
          rx="4"
          fill="#080808"
          stroke="rgba(255,255,255,0.14)"
        />
        <text x="16" y="24" className="svg-badge">
          OUT OF SCOPE · PEER AGENT BUS
        </text>
        <text x="16" y="46" className="svg-node-title">
          swarm-mcp
        </text>
        <text x="16" y="64" className="svg-node-sub">
          Droid ↔ Droid Messaging
        </text>
        <line x1="0" y1="78" x2="328" y2="78" stroke="rgba(255,255,255,0.08)" />

        <text x="16" y="102" className="svg-code-line">
          DIRECTION
        </text>
        <text x="16" y="122" className="svg-item-title">
          Internal peer coordination &amp; task boards
        </text>

        <text x="16" y="154" className="svg-code-line">
          IDENTITY
        </text>
        <text x="16" y="172" className="svg-item-sub">
          Internal assemblySessionId &amp; agent senders
        </text>

        <text x="16" y="204" className="svg-code-line">
          VESPER CONTRACT
        </text>
        <text x="16" y="222" className="svg-item-sub">
          Zero impersonation: outbound notes stamp
        </text>
        <text x="16" y="238" className="svg-item-sub">
          [external=eve]; CAS board writes opt-in.
        </text>

        <rect
          x="16"
          y="256"
          width="296"
          height="20"
          rx="2"
          fill="#000000"
          stroke="rgba(255,255,255,0.1)"
        />
        <text x="164" y="270" textAnchor="middle" className="svg-item-sub">
          Boundary: Internal Swarm Protocol
        </text>
      </g>

      {/* Divider 2 */}
      <line x1="744" y1="68" x2="744" y2="318" stroke="rgba(255,255,255,0.12)" strokeDasharray="3 4" />
      <rect x="730" y="176" width="28" height="22" rx="2" fill="#030303" stroke="rgba(255,255,255,0.18)" />
      <text x="744" y="191" textAnchor="middle" className="svg-code-line">
        ≠
      </text>

      {/* Column 3: Vesper (Highlighted) */}
      <g transform="translate(764, 48)" data-svg-card="bound-vesper">
        <rect
          x="0"
          y="0"
          width="332"
          height="290"
          rx="4"
          fill="#0b0b0b"
          stroke="#ffffff"
          strokeOpacity="0.52"
        />
        <text x="16" y="24" className="svg-badge-bright">
          THIS REPOSITORY · CLOUD DURABLE RUNTIME
        </text>
        <text x="16" y="46" className="svg-node-title">
          Vesper (@vesper/*)
        </text>
        <text x="16" y="64" className="svg-node-sub">
          Vercel eve / HarnessV2 → Factory Droid
        </text>
        <line x1="0" y1="78" x2="332" y2="78" stroke="rgba(255,255,255,0.14)" />

        <text x="16" y="102" className="svg-code-line">
          DIRECTION
        </text>
        <text x="16" y="122" className="svg-item-title">
          Vercel workflows host durable Droid runs
        </text>

        <text x="16" y="154" className="svg-code-line">
          PRIMITIVES
        </text>
        <text x="16" y="172" className="svg-item-sub">
          HarnessV2 · VercelSandbox · world-vercel
        </text>

        <text x="16" y="204" className="svg-code-line">
          OPTIONAL BRIDGE
        </text>
        <text x="16" y="222" className="svg-item-sub">
          /handoff-to-eve (explicit trigger only) +
        </text>
        <text x="16" y="238" className="svg-item-sub">
          outbound status sync with zero ingress.
        </text>

        <rect x="16" y="256" width="300" height="20" rx="2" fill="#ffffff" />
        <text x="166" y="270" textAnchor="middle" className="svg-step-pill-dark">
          Boundary: Serverless Durable Cloud Host
        </text>
      </g>

      {/* Bottom Orthogonal Invariant Rail (two clean centered lines, ample margins) */}
      <g transform="translate(24, 356)" data-svg-card="bound-invariant">
        <rect
          x="0"
          y="0"
          width="1072"
          height="56"
          rx="4"
          fill="#070707"
          stroke="rgba(255,255,255,0.12)"
        />
        <circle cx="18" cy="21" r="3" fill="#22c55e" />
        <text x="32" y="25" className="svg-badge-bright">
          NON-INTERCEPTION INVARIANT
        </text>
        <text x="32" y="43" className="svg-item-sub">
          Factory rules (AGENTS.md, .factory/skills) stay untouched · Zero background hooks · Zero impersonated senders
        </text>
      </g>
    </svg>
  );
}

export interface SystemDiagramsProps {
  readonly defaultTab?: DiagramTabId;
  readonly testIdPrefix?: string;
}

export function SystemDiagrams({
  defaultTab = 'topology',
  testIdPrefix = 'system-diagrams',
}: SystemDiagramsProps) {
  const [activeTab, setActiveTab] = useState<DiagramTabId>(defaultTab);
  const current = DIAGRAM_TABS.find((t) => t.id === activeTab) ?? DIAGRAM_TABS[0]!;

  return (
    <div className="diagram-shell" data-testid={testIdPrefix}>
      <div className="diagram-topbar">
        <div className="diagram-tabs" role="tablist" aria-label="Vesper architectural diagrams">
          {DIAGRAM_TABS.map((tab) => {
            const isActive = tab.id === activeTab;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={isActive}
                onClick={() => setActiveTab(tab.id)}
                className={`diagram-tab-btn${isActive ? ' active' : ''}`}
                data-testid={`${testIdPrefix}-tab-${tab.id}`}
              >
                <span className="diagram-tab-idx">{tab.index}</span>
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>

        <div className="diagram-figure-meta mono">
          <span className="status-dot green" aria-hidden="true" />
          <span>{current.figure}</span>
        </div>
      </div>

      <div className="diagram-canvas-wrap" role="tabpanel" data-testid={`${testIdPrefix}-panel`}>
        {activeTab === 'topology' ? <TopologyDiagramSvg /> : null}
        {activeTab === 'sequence' ? <SequenceDiagramSvg /> : null}
        {activeTab === 'boundaries' ? <BoundariesDiagramSvg /> : null}
      </div>

      <div className="diagram-footer">
        <p className="diagram-caption">{current.caption}</p>
        <div className="diagram-legend mono">
          <span>
            <span className="legend-line solid" aria-hidden="true" />
            Sync / Data flow
          </span>
          <span>
            <span className="legend-line dashed" aria-hidden="true" />
            Async / OTel / Webhook
          </span>
        </div>
      </div>
    </div>
  );
}
