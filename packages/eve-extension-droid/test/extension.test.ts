import { describe, expect, it } from 'vitest';
import {
  DEFAULT_DROID_NETWORK_ALLOWLIST,
  DEFAULT_DROID_SHA256,
  DEFAULT_DROID_VERSION,
} from '@vesper/harness-droid';
import droidExtension, {
  droidExtensionConfigSchema,
} from '../extension/extension.js';

describe('@vesper/eve-extension-droid extension config', () => {
  it('applies safe defaults when mounted with an empty config object', () => {
    const mounted = droidExtension({});
    expect(mounted).toBeDefined();

    expect(droidExtension.config).toEqual({
      droidVersion: DEFAULT_DROID_VERSION,
      droidSha256: DEFAULT_DROID_SHA256,
      defaultAutonomy: 'low',
      maxAutonomyCeiling: 'medium',
      model: undefined,
      emitOtelSpans: true,
      wallClockTimeoutMs: 15 * 60 * 1000,
      budgetCapUsd: undefined,
      networkPolicyAllow: [...DEFAULT_DROID_NETWORK_ALLOWLIST],
      approvalPolicy: 'auto',
    });
  });

  it('accepts custom model, guardrails, approvalPolicy, and allowlisted hosts', () => {
    droidExtension({
      droidVersion: '1.28.0',
      droidSha256: 'a'.repeat(64),
      defaultAutonomy: 'medium',
      maxAutonomyCeiling: 'high',
      model: 'anthropic/claude-sonnet-4.6',
      emitOtelSpans: false,
      wallClockTimeoutMs: 120_000,
      budgetCapUsd: 2.5,
      networkPolicyAllow: ['api.factory.ai', 'ai-gateway.vercel.sh'],
      approvalPolicy: 'always',
    });

    expect(droidExtension.config.model).toBe('anthropic/claude-sonnet-4.6');
    expect(droidExtension.config.budgetCapUsd).toBe(2.5);
    expect(droidExtension.config.approvalPolicy).toBe('always');
    expect(droidExtension.config.maxAutonomyCeiling).toBe('high');

    // Reset extension singleton to defaults for subsequent tests.
    droidExtension({});
  });

  it('rejects defaultAutonomy exceeding maxAutonomyCeiling', () => {
    expect(() =>
      droidExtension({
        defaultAutonomy: 'high',
        maxAutonomyCeiling: 'medium',
      }),
    ).toThrow(/Invalid extension config.*defaultAutonomy/i);

    const parsed = droidExtensionConfigSchema.safeParse({
      defaultAutonomy: 'medium',
      maxAutonomyCeiling: 'low',
    });
    expect(parsed.success).toBe(false);
  });

  it('rejects unpinned versions, malformed SHA-256 digests, and wildcard egress hosts', () => {
    expect(() =>
      droidExtension({
        droidVersion: 'latest',
      }),
    ).toThrow(/pinned semver/i);

    expect(() =>
      droidExtension({
        droidSha256: 'not-a-sha',
      }),
    ).toThrow(/64-character SHA-256/i);

    expect(() =>
      droidExtension({
        networkPolicyAllow: ['api.factory.ai', '*'],
      }),
    ).toThrow(/Wildcard/i);
  });
});
