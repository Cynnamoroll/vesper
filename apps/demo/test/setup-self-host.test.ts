import { describe, expect, it } from 'vitest';
import {
  calculateShannonEntropyBits,
  evaluateSelfHostPreflight,
  runCli,
} from '../../../scripts/setup-self-host';

const STRONG_SECRET = 'k9P2mX7vQ4rT8nL1zW6bY3cF5hJ0sD2aE8gU4pV9qR1xM7nK';

describe('scripts/setup-self-host preflight CLI', () => {
  it('prefers VERCEL_OIDC_TOKEN over static VERCEL_TOKEN and passes with strong webhook secret', () => {
    const report = evaluateSelfHostPreflight({
      VERCEL_OIDC_TOKEN: 'oidc_jwt_live_token_value',
      VERCEL_TOKEN: 'static_fallback_token',
      VERCEL_TEAM_ID: 'team_acme_eng',
      VERCEL_PROJECT_ID: 'prj_vesper_prod',
      VERCEL_WEBHOOK_SECRET: STRONG_SECRET,
      FACTORY_API_KEY: 'fk_live_1234567890abcdef',
    });

    expect(report.ok).toBe(true);
    expect(report.authMode).toBe('oidc');
    expect(report.commands.traces).toContain('--sample-rate 1.0');
    expect(report.commands.traces).toContain('/eve/v1');
    expect(report.commands.traces).toContain('/.well-known/workflow');
    expect(report.commands.link).toBe('npx eve link');
    expect(report.commands.deploy).toBe('npx eve deploy');
  });

  it('fails check when webhook secret has low entropy or required vars are missing', () => {
    const report = evaluateSelfHostPreflight({
      VERCEL_TOKEN: 'static_token_value',
      VERCEL_TEAM_ID: 'team_acme',
      VERCEL_PROJECT_ID: 'prj_vesper',
      VERCEL_WEBHOOK_SECRET: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
      FACTORY_API_KEY: 'fk_live_123456',
    });

    expect(calculateShannonEntropyBits('aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa')).toBe(0);
    expect(report.ok).toBe(false);
    expect(report.authMode).toBe('static-token');
    expect(report.checks.find((c) => c.id === 'webhook-secret')?.severity).toBe('fail');
  });

  it('warns on partially configured Slack channel and supports --check --json CLI flags', () => {
    const res = runCli(['--check', '--json'], {
      VERCEL_OIDC_TOKEN: 'oidc_token_valid',
      VERCEL_TEAM_ID: 'team_acme',
      VERCEL_PROJECT_ID: 'prj_vesper',
      VERCEL_WEBHOOK_SECRET: STRONG_SECRET,
      SLACK_BOT_TOKEN: 'xoxb-12345',
    });

    expect(res.exitCode).toBe(0);
    const parsed = JSON.parse(res.output) as ReturnType<typeof evaluateSelfHostPreflight>;
    expect(parsed.ok).toBe(true);
    expect(parsed.checks.find((c) => c.id === 'channel-slack')?.severity).toBe('warn');
  });

  it('returns exitCode 1 with --check when required Vercel/Factory config is missing', () => {
    const res = runCli(['--check', '--json'], {});
    expect(res.exitCode).toBe(1);
  });
});
