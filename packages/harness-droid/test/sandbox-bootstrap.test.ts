import { createHash } from 'node:crypto';
import type { HarnessV2NetworkPolicy, HarnessV2RequestTransformation } from '@ai-sdk/harness';
import { describe, expect, it, vi } from 'vitest';
import {
  buildDroidBootstrapRecipe,
  DroidBootstrapSecurityError,
  prepareDroidSandbox,
  toHarnessNetworkPolicy,
  validateNoBakedSecrets,
  verifySha256Digest,
  type DroidSandboxRunner,
} from '../src/index.js';

const VALID_BINARY = 'factory-droid-binary-payload-v1.28.0';
const VALID_SHA256 = createHash('sha256').update(VALID_BINARY).digest('hex');
const WRONG_SHA256 = createHash('sha256').update('tampered-binary').digest('hex');

describe('Droid sandbox bootstrap', () => {
  it('verifies pinned version and SHA-256 digest and rejects unpinned versions', () => {
    expect(verifySha256Digest(VALID_BINARY, VALID_SHA256).ok).toBe(true);
    expect(verifySha256Digest('tampered', VALID_SHA256).ok).toBe(false);

    expect(() =>
      buildDroidBootstrapRecipe({ droidVersion: 'latest', droidSha256: VALID_SHA256 }),
    ).toThrow(DroidBootstrapSecurityError);

    expect(() =>
      buildDroidBootstrapRecipe({ droidVersion: '1.28.0', droidSha256: 'not-a-sha' }),
    ).toThrow(DroidBootstrapSecurityError);

    const recipe = buildDroidBootstrapRecipe({
      droidVersion: '1.28.0',
      droidSha256: VALID_SHA256,
    });
    expect(recipe.harnessId).toBe('droid');
    expect(recipe.files.some((f) => f.content.includes(VALID_SHA256))).toBe(true);
    expect(
      recipe.files.some((f) => f.content.includes('FACTORY_DROID_AUTO_UPDATE_ENABLED=false')),
    ).toBe(true);
  });

  it('rejects recipes that attempt to bake secrets into snapshots', () => {
    expect(() =>
      buildDroidBootstrapRecipe({
        droidVersion: '1.28.0',
        droidSha256: VALID_SHA256,
        extraFiles: [
          {
            path: 'droid/leaked.env',
            content: 'FACTORY_API_KEY=fk-supersecretvalue123456',
          },
        ],
      }),
    ).toThrow(DroidBootstrapSecurityError);

    expect(() =>
      validateNoBakedSecrets({
        harnessId: 'droid',
        bootstrapDir: 'droid',
        files: [],
        commands: [
          {
            command: 'export VERCEL_OIDC_TOKEN=eyJhbGciOiJSUzI1NiJ9.secretpayload && droid',
          },
        ],
      }),
    ).toThrow(DroidBootstrapSecurityError);
  });

  it('prepares sandbox with pinned SHA-256 verification, networkPolicy.allow, and runtime-only credentials', async () => {
    const appliedPolicies: HarnessV2NetworkPolicy[] = [];
    const appliedTransforms: ReadonlyArray<HarnessV2RequestTransformation>[] = [];
    const writtenFiles: Array<{ path: string; content: string }> = [];

    const sandbox: DroidSandboxRunner = {
      id: 'sbx-vercel-1',
      setNetworkPolicy: vi.fn(async (policy) => {
        appliedPolicies.push(policy);
      }),
      addRequestTransformations: vi.fn(async (transforms) => {
        appliedTransforms.push(transforms);
      }),
      writeTextFile: vi.fn(async ({ path, content }) => {
        writtenFiles.push({ path, content });
      }),
      run: vi.fn(async ({ command }) => {
        if (command.startsWith('sha256sum')) {
          return { exitCode: 0, stdout: `${VALID_SHA256}  /root/.local/bin/droid\n`, stderr: '' };
        }
        return { exitCode: 0, stdout: 'installed', stderr: '' };
      }),
    };

    const result = await prepareDroidSandbox({
      sandbox,
      droidVersion: '1.28.0',
      droidSha256: VALID_SHA256,
      networkPolicy: {
        allow: ['api.factory.ai', 'ai-gateway.vercel.sh'],
      },
      credentials: {
        factoryApiKey: 'fk-ephemeral-runtime-secret-999999',
        vercelOidcToken: 'oidc-ephemeral-token-888888',
      },
    });

    expect(result.verifiedSha256).toBe(VALID_SHA256);
    expect(appliedPolicies).toEqual([
      {
        mode: 'custom',
        allowedHosts: ['api.factory.ai', 'ai-gateway.vercel.sh'],
        deniedCIDRs: ['169.254.169.254/32'],
      },
    ]);

    // Secrets must NEVER appear in bootstrap files
    for (const file of writtenFiles) {
      expect(file.content).not.toContain('fk-ephemeral-runtime-secret-999999');
      expect(file.content).not.toContain('oidc-ephemeral-token-888888');
    }

    // Secrets are injected out-of-sandbox via request transformations, and sandbox process receives placeholders
    expect(appliedTransforms).toHaveLength(1);
    expect(appliedTransforms[0]).toHaveLength(2);
    expect(result.runtimeEnv.FACTORY_DROID_AUTO_UPDATE_ENABLED).toBe('false');
    expect(result.runtimeEnv.FACTORY_API_KEY).toBe('vesper-brokered-factory-credential');
    expect(result.runtimeEnv.VERCEL_OIDC_TOKEN).toBe('vesper-brokered-vercel-oidc-token');
  });

  it('fails closed when installed binary SHA-256 mismatches expected checksum', async () => {
    const sandbox: DroidSandboxRunner = {
      id: 'sbx-tampered',
      run: vi.fn(async ({ command }) => {
        if (command.startsWith('sha256sum')) {
          return { exitCode: 0, stdout: `${WRONG_SHA256}  /root/.local/bin/droid\n`, stderr: '' };
        }
        return { exitCode: 0, stdout: '', stderr: '' };
      }),
    };

    await expect(
      prepareDroidSandbox({
        sandbox,
        droidVersion: '1.28.0',
        droidSha256: VALID_SHA256,
      }),
    ).rejects.toMatchObject({
      code: 'CHECKSUM_MISMATCH',
    });
  });

  it('enforces explicit networkPolicy.allow and rejects wildcards', () => {
    expect(toHarnessNetworkPolicy({ allow: [] })).toEqual({ mode: 'deny-all' });
    expect(() => toHarnessNetworkPolicy({ allow: ['*'] })).toThrow(
      DroidBootstrapSecurityError,
    );
    expect(
      toHarnessNetworkPolicy({
        allow: ['api.factory.ai', 'api.factory.ai', 'registry.npmjs.org'],
      }),
    ).toEqual({
      mode: 'custom',
      allowedHosts: ['api.factory.ai', 'registry.npmjs.org'],
      deniedCIDRs: ['169.254.169.254/32'],
    });
  });
});
