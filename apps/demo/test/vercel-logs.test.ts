import { createHmac } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import {
  fetchVercelDeploymentLogs,
  summarizeDeploymentLogs,
  verifyVercelWebhookSignature,
} from '../src/lib/vercel-logs';

describe('vercel-logs client and summarizer', () => {
  it('fetches JSON array logs with Bearer auth and teamId query param', async () => {
    const fetchMock = vi.fn<typeof fetch>(async (input, init) => {
      const url = new URL(String(input));
      expect(url.pathname).toBe('/v3/deployments/dpl_abc123/events');
      expect(url.searchParams.get('teamId')).toBe('team_42');
      expect(url.searchParams.get('builds')).toBe('1');
      expect((init?.headers as Record<string, string>).Authorization).toBe(
        'Bearer oidc_test_token',
      );
      return new Response(
        JSON.stringify([
          { type: 'stdout', text: 'Running "npm run build"' },
          {
            type: 'stderr',
            text: "src/app/api/runs/route.ts:14:5 - error TS2339: Property 'traceId' does not exist",
          },
        ]),
        { status: 200 },
      );
    });

    const events = await fetchVercelDeploymentLogs({
      deploymentId: 'dpl_abc123',
      token: 'oidc_test_token',
      teamId: 'team_42',
      fetchImpl: fetchMock,
    });

    expect(events).toHaveLength(2);
    const summary = summarizeDeploymentLogs('dpl_abc123', events);
    expect(summary.errorCount).toBe(1);
    expect(summary.failingCommand).toBe('npm run build');
    expect(summary.suspectedFiles).toContain('src/app/api/runs/route.ts');
    expect(summary.primaryError).toContain('TS2339');
  });

  it('parses newline-delimited JSON event streams', async () => {
    const ndjson = [
      JSON.stringify({ type: 'stdout', payload: { text: 'Command "next build" started' } }),
      JSON.stringify({ type: 'error', payload: { text: 'TypeError: Cannot read properties of undefined in src/lib/auth.ts:22' } }),
    ].join('\n');

    const fetchMock = vi.fn<typeof fetch>(
      async () => new Response(ndjson, { status: 200 }),
    );

    const events = await fetchVercelDeploymentLogs({
      deploymentId: 'dpl_ndjson',
      token: 'tok',
      fetchImpl: fetchMock,
    });

    const summary = summarizeDeploymentLogs('dpl_ndjson', events);
    expect(summary.totalEvents).toBe(2);
    expect(summary.suspectedFiles).toContain('src/lib/auth.ts');
    expect(summary.digest).toContain('dpl_ndjson');
  });

  it('verifies Vercel HMAC-SHA1 and SHA256 webhook signatures', () => {
    const secret = '0123456789abcdef0123456789abcdef0123456789abcdef';
    const body = JSON.stringify({ type: 'deployment.error' });
    const sha1Sig = createHmac('sha1', secret).update(body).digest('hex');
    const sha256Sig = `sha256=${createHmac('sha256', secret).update(body).digest('hex')}`;

    expect(verifyVercelWebhookSignature(body, sha1Sig, secret)).toEqual({
      valid: true,
      algorithm: 'sha1',
    });
    expect(verifyVercelWebhookSignature(body, sha256Sig, secret)).toEqual({
      valid: true,
      algorithm: 'sha256',
    });
    expect(verifyVercelWebhookSignature(body, 'deadbeef', secret).valid).toBe(false);
  });

  it('prefers VERCEL_OIDC_TOKEN over VERCEL_TOKEN when both env vars are set', async () => {
    const prevOidc = process.env.VERCEL_OIDC_TOKEN;
    const prevToken = process.env.VERCEL_TOKEN;
    process.env.VERCEL_OIDC_TOKEN = 'oidc_preferred_token';
    process.env.VERCEL_TOKEN = 'static_fallback_token';

    try {
      let seenAuth: string | undefined;
      const fetchMock = vi.fn<typeof fetch>(async (_input, init) => {
        seenAuth = (init?.headers as Record<string, string>).Authorization;
        return new Response('[]', { status: 200 });
      });

      await fetchVercelDeploymentLogs({
        deploymentId: 'dpl_oidc_pref',
        fetchImpl: fetchMock,
      });

      expect(seenAuth).toBe('Bearer oidc_preferred_token');
    } finally {
      if (prevOidc === undefined) delete process.env.VERCEL_OIDC_TOKEN;
      else process.env.VERCEL_OIDC_TOKEN = prevOidc;
      if (prevToken === undefined) delete process.env.VERCEL_TOKEN;
      else process.env.VERCEL_TOKEN = prevToken;
    }
  });
});
