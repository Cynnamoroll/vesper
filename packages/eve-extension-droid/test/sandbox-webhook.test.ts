import { createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_DROID_SHA256,
  DroidBootstrapSecurityError,
  type DroidSandboxRunner,
} from '@vesper/harness-droid';
import {
  createDroidSandboxEnvironment,
  handleSandboxExpiringWebhook,
  prepareDroidVercelSandboxSession,
  verifyVercelWebhookSignature,
} from '../src/sandbox.js';
import { MemoryDroidCheckpointStore } from '../extension/lib/checkpoint-store.js';

function signBody(
  body: string,
  secret: string,
  algorithm: 'sha1' | 'sha256' = 'sha1',
  prefix = false,
): string {
  const hex = createHmac(algorithm, secret).update(body).digest('hex');
  return prefix ? `${algorithm}=${hex}` : hex;
}

describe('sandbox environment helper and sandbox.session.expiring webhook', () => {
  it('verifies HMAC-SHA1 and HMAC-SHA256 x-vercel-signature headers cleanly', () => {
    const body = JSON.stringify({
      type: 'sandbox.session.expiring',
      payload: { sandboxId: 'sbx_123' },
    });
    const secret = 'whsec_test_secret_12345';

    const sha1Sig = signBody(body, secret, 'sha1');
    expect(verifyVercelWebhookSignature(body, sha1Sig, secret)).toEqual({
      valid: true,
      algorithm: 'sha1',
    });

    const sha256Prefixed = signBody(body, secret, 'sha256', true);
    expect(verifyVercelWebhookSignature(body, sha256Prefixed, secret)).toEqual({
      valid: true,
      algorithm: 'sha256',
    });

    const sha256Raw = signBody(body, secret, 'sha256', false);
    expect(verifyVercelWebhookSignature(body, sha256Raw, secret)).toEqual({
      valid: true,
      algorithm: 'sha256',
    });

    // Tampered payload or wrong secret must fail.
    expect(
      verifyVercelWebhookSignature(`${body} `, sha1Sig, secret).valid,
    ).toBe(false);
    expect(
      verifyVercelWebhookSignature(body, sha1Sig, 'wrong_secret').valid,
    ).toBe(false);
    expect(verifyVercelWebhookSignature(body, null, secret).valid).toBe(false);
  });

  it('rejects invalid signatures on handleSandboxExpiringWebhook with HTTP 401', async () => {
    const store = new MemoryDroidCheckpointStore();
    const body = JSON.stringify({
      type: 'sandbox.session.expiring',
      payload: { sandboxId: 'sbx_unauth' },
    });

    const req = new Request('https://agent.example.com/webhooks/sandbox', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-vercel-signature': 'deadbeef'.repeat(5),
      },
      body,
    });

    const result = await handleSandboxExpiringWebhook(req, {
      webhookSecret: 'real_secret',
      checkpointStore: store,
    });

    expect(result.ok).toBe(false);
    expect(result.httpStatus).toBe(401);
    expect(result.action).toBe('rejected');
    expect(await store.list()).toHaveLength(0);
  });

  it('checkpoints git state and flushes Droid sessionId into durable store on valid expiring webhook', async () => {
    const store = new MemoryDroidCheckpointStore();
    await store.set({
      stepKey: 'step_expiring_01',
      runId: 'eve_run_exp_01',
      sessionId: 'droid_sess_exp_01',
      sandboxId: 'sbx_exp_01',
      commitSha: 'aaaa0000aaaa0000aaaa0000aaaa0000aaaa0000',
      pendingApproval: null,
      status: 'running',
      traceId: 'trace_exp_01',
      updatedAt: '2026-12-26T18:00:00.000Z',
    });

    const runner: DroidSandboxRunner = {
      id: 'sbx_exp_01',
      async run({ command }) {
        if (command.includes('--abbrev-ref')) {
          return { exitCode: 0, stdout: 'feat/hibernate-test\n', stderr: '' };
        }
        if (command.includes('git rev-parse HEAD')) {
          return {
            exitCode: 0,
            stdout: 'bbbb1111bbbb1111bbbb1111bbbb1111bbbb1111\n',
            stderr: '',
          };
        }
        if (command.includes('git diff')) {
          return {
            exitCode: 0,
            stdout: 'diff --git a/index.ts b/index.ts\n+console.log("hi");\n',
            stderr: '',
          };
        }
        return { exitCode: 0, stdout: '', stderr: '' };
      },
    };

    const secret = 'vercel_webhook_secret_xyz';
    const body = JSON.stringify({
      id: 'evt_01',
      type: 'sandbox.session.expiring',
      payload: {
        sandboxId: 'sbx_exp_01',
        expiresAt: '2026-12-26T18:10:00.000Z',
        remainingMs: 30_000,
      },
    });

    const req = new Request('https://agent.example.com/webhooks/sandbox', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-vercel-signature': signBody(body, secret, 'sha256', true),
      },
      body,
    });

    const result = await handleSandboxExpiringWebhook(req, {
      webhookSecret: secret,
      checkpointStore: store,
      sandboxRunner: runner,
      now: () => '2026-12-26T18:09:30.000Z',
    });

    expect(result.ok).toBe(true);
    expect(result.httpStatus).toBe(200);
    expect(result.action).toBe('hibernated');
    expect(result.signatureAlgorithm).toBe('sha256');
    expect(result.sessionId).toBe('droid_sess_exp_01');
    expect(result.stepKey).toBe('step_expiring_01');
    expect(result.commitSha).toBe('bbbb1111bbbb1111bbbb1111bbbb1111bbbb1111');
    expect(result.diffCaptured).toBe(true);
    expect(result.branch).toBe('feat/hibernate-test');

    const stored = await store.get('step_expiring_01');
    expect(stored?.status).toBe('hibernated');
    expect(stored?.sessionId).toBe('droid_sess_exp_01');
    expect(stored?.commitSha).toBe('bbbb1111bbbb1111bbbb1111bbbb1111bbbb1111');
    expect(stored?.diff).toContain('console.log("hi")');
  });

  it('creates a secret-free VercelSandbox environment and rejects baked secrets or wildcards', async () => {
    const env = createDroidSandboxEnvironment({
      droidVersion: '1.28.0',
      droidSha256: DEFAULT_DROID_SHA256,
      networkPolicyAllow: ['api.factory.ai', 'ai-gateway.vercel.sh'],
    });

    expect(env.provider).toBe('vercel');
    expect(typeof env.open).toBe('function');

    // Rejects secrets in snapshot env or extra bootstrap files.
    expect(() =>
      createDroidSandboxEnvironment({
        env: { FACTORY_API_KEY: 'fk-secret-key-should-never-be-baked' },
      }),
    ).toThrow(DroidBootstrapSecurityError);

    expect(() =>
      createDroidSandboxEnvironment({
        extraBootstrapFiles: [
          {
            path: 'droid/leak.env',
            content: 'VERCEL_OIDC_TOKEN=eyJhbGciOiJSUzI1NiJ9.secret',
          },
        ],
      }),
    ).toThrow(DroidBootstrapSecurityError);

    expect(() =>
      createDroidSandboxEnvironment({
        networkPolicyAllow: ['*'],
      }),
    ).toThrow(DroidBootstrapSecurityError);

    // Exercise prepareDroidVercelSandboxSession with a mock sandbox to confirm SHA-256 verification and zero secrets.
    const writtenFiles: Array<{ path: string; content: string }> = [];
    const commandsRun: Array<{
      command: string;
      workingDirectory?: string;
      env?: Record<string, string>;
    }> = [];

    const prepared = await prepareDroidVercelSandboxSession(
      {
        async writeTextFile(opts) {
          writtenFiles.push({ path: opts.path, content: opts.content });
        },
        async run(opts) {
          commandsRun.push({
            command: opts.command,
            workingDirectory: opts.workingDirectory,
            env: opts.env,
          });
          if (opts.command.includes('sha256sum')) {
            return {
              exitCode: 0,
              stdout: `${DEFAULT_DROID_SHA256}  /root/.local/bin/droid\n`,
              stderr: '',
            };
          }
          return { exitCode: 0, stdout: 'installed', stderr: '' };
        },
      },
      {
        droidVersion: '1.28.0',
        droidSha256: DEFAULT_DROID_SHA256,
      },
    );

    expect(prepared.verifiedSha256).toBe(DEFAULT_DROID_SHA256);
    expect(writtenFiles.some((f) => f.path === 'droid/install-droid.sh')).toBe(
      true,
    );
    expect(
      commandsRun.find((c) => c.command.includes('install-droid.sh'))
        ?.workingDirectory,
    ).toBe('droid');
    for (const file of writtenFiles) {
      expect(file.content).not.toMatch(/FACTORY_API_KEY\s*=/);
      expect(file.content).not.toMatch(/VERCEL_OIDC_TOKEN\s*=/);
    }
    expect(
      commandsRun.every(
        (c) => c.env?.FACTORY_DROID_AUTO_UPDATE_ENABLED === 'false',
      ),
    ).toBe(true);
  });
});
