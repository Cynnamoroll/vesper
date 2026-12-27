'use client';

import { useState } from 'react';

interface PackageEntry {
  readonly id: string;
  readonly name: string;
  readonly role: string;
  readonly install: string;
  readonly filename: string;
  readonly code: string;
}

const PACKAGES: ReadonlyArray<PackageEntry> = [
  {
    id: 'harness-droid',
    name: '@vesper/harness-droid',
    role: 'AI SDK HarnessV2 adapter, VercelSandbox bootstrap, OTel mapper, and approval bridge.',
    install: 'monorepo · packages/harness-droid',
    filename: 'harness.ts',
    code: `import { createDroidHarness } from '@vesper/harness-droid';

export const vesperHarness = createDroidHarness({
  droidVersion: '1.28.0',
  defaultAutonomy: 'low',
  maxAutonomyCeiling: 'medium',
  model: 'anthropic/claude-sonnet-4.6',
  emitOtelSpans: true,
  preserveFactoryProjectRules: true,
});`,
  },
  {
    id: 'eve-extension-droid',
    name: '@vesper/eve-extension-droid',
    role: 'eve 1.0 extension exporting durable droid_run / droid_status tools, sandbox helper, and evals.',
    install: 'monorepo · packages/eve-extension-droid',
    filename: 'agent/sandbox.ts',
    code: `import { createDroidSandboxEnvironment } from '@vesper/eve-extension-droid/sandbox';

export default createDroidSandboxEnvironment({
  droidVersion: '1.28.0',
  networkPolicyAllow: [
    'api.factory.ai',
    'downloads.factory.ai',
    'ai-gateway.vercel.sh',
    'github.com',
  ],
});`,
  },
  {
    id: 'droid-plugin-vercel-eve',
    name: '@vesper/droid-plugin-vercel-eve',
    role: 'Zero-footprint Factory Droid plugin adding the optional /handoff-to-eve team skill.',
    install: 'monorepo · packages/droid-plugin-vercel-eve',
    filename: '.factory/skills/handoff-to-eve/SKILL.md',
    code: `# /handoff-to-eve
Hand off a long-running local coding task to your company's
Vercel eve 1.0 Vesper deployment with full git context,
autonomy ceiling, and Agent Runs trace correlation.`,
  },
  {
    id: 'swarm-status-bridge',
    name: '@vesper/swarm-status-bridge',
    role: 'Zero-ingress outbound status bridge tagging Factory session updates as external=eve.',
    install: 'monorepo · packages/swarm-status-bridge',
    filename: 'status-sync.ts',
    code: `import { postEveRunStatus } from '@vesper/swarm-status-bridge';

await postEveRunStatus({
  sessionId: 'droid_sess_8a1f',
  runId: 'eve_run_4c21',
  traceId: '9b2e8c0147f2a8b9139f4a21c8e7b10d',
  status: 'completed',
  summary: 'Patched PKCE race and opened PR #418.',
  prUrl: 'https://github.com/acme/app/pull/418',
});`,
  },
];

export function PackageShowcase() {
  const [selectedId, setSelectedId] = useState<string>('harness-droid');
  const [copied, setCopied] = useState<boolean>(false);
  const current = PACKAGES.find((p) => p.id === selectedId) ?? PACKAGES[0]!;

  async function copyCode() {
    try {
      await navigator.clipboard.writeText(current.code);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      setCopied(false);
    }
  }

  return (
    <div data-testid="package-showcase">
      <div className="tabs-bar" role="tablist" aria-label="Vesper packages">
        {PACKAGES.map((pkg) => (
          <button
            key={pkg.id}
            type="button"
            role="tab"
            aria-selected={pkg.id === current.id}
            onClick={() => {
              setSelectedId(pkg.id);
              setCopied(false);
            }}
            className={`tab-btn${pkg.id === current.id ? ' active' : ''}`}
          >
            {pkg.name}
          </button>
        ))}
      </div>

      <div className="code-frame">
        <div className="code-frame-head">
          <div className="code-frame-meta">
            <span style={{ color: 'var(--text-primary)' }}>{current.filename}</span>
            <span style={{ color: 'var(--text-muted)' }}>·</span>
            <span style={{ color: 'var(--text-secondary)' }}>{current.install}</span>
          </div>
          <button
            type="button"
            onClick={copyCode}
            className="btn btn-ghost btn-sm"
            aria-label="Copy snippet"
          >
            {copied ? 'Copied' : 'Copy'}
          </button>
        </div>
        <div className="code-frame-role">{current.role}</div>
        <pre className="code-pre">
          <code>{current.code}</code>
        </pre>
      </div>
    </div>
  );
}
