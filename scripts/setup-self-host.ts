import { realpathSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

export type CheckSeverity = 'pass' | 'warn' | 'fail';

export interface PreflightCheckResult {
  readonly id: string;
  readonly label: string;
  readonly severity: CheckSeverity;
  readonly message: string;
}

export interface SelfHostPreflightReport {
  readonly ok: boolean;
  readonly authMode: 'oidc' | 'static-token' | 'missing';
  readonly checks: ReadonlyArray<PreflightCheckResult>;
  readonly commands: {
    readonly link: string;
    readonly build: string;
    readonly traces: string;
    readonly deploy: string;
  };
}

export function calculateShannonEntropyBits(value: string): number {
  if (!value) return 0;
  const counts = new Map<string, number>();
  for (const ch of value) {
    counts.set(ch, (counts.get(ch) ?? 0) + 1);
  }
  let entropyPerChar = 0;
  for (const count of counts.values()) {
    const p = count / value.length;
    entropyPerChar -= p * Math.log2(p);
  }
  return entropyPerChar * value.length;
}

function isPlaceholder(value: string | undefined): boolean {
  if (!value) return true;
  const trimmed = value.trim();
  if (!trimmed) return true;
  return /^(?:team_x+|prj_x+|changeme|replace_me|your_|example)/i.test(trimmed);
}

/**
 * Evaluates all required and optional Vercel + Factory self-hosting variables
 * without mutating files, environment, or remote resources.
 */
export function evaluateSelfHostPreflight(
  env: Readonly<Record<string, string | undefined>>,
): SelfHostPreflightReport {
  const checks: PreflightCheckResult[] = [];

  const oidcToken = env.VERCEL_OIDC_TOKEN?.trim();
  const staticToken = env.VERCEL_TOKEN?.trim();
  let authMode: SelfHostPreflightReport['authMode'] = 'missing';

  if (oidcToken && !isPlaceholder(oidcToken)) {
    authMode = 'oidc';
    checks.push({
      id: 'vercel-auth',
      label: 'Vercel Authentication (OIDC precedence)',
      severity: 'pass',
      message: staticToken
        ? 'VERCEL_OIDC_TOKEN is present and takes precedence over static VERCEL_TOKEN.'
        : 'VERCEL_OIDC_TOKEN is configured for short-lived federated auth.',
    });
  } else if (staticToken && !isPlaceholder(staticToken)) {
    authMode = 'static-token';
    checks.push({
      id: 'vercel-auth',
      label: 'Vercel Authentication (OIDC precedence)',
      severity: 'warn',
      message:
        'Using static VERCEL_TOKEN fallback. Prefer VERCEL_OIDC_TOKEN via `eve link` / Vercel runtime OIDC.',
    });
  } else {
    checks.push({
      id: 'vercel-auth',
      label: 'Vercel Authentication (OIDC precedence)',
      severity: 'fail',
      message:
        'Missing VERCEL_OIDC_TOKEN and VERCEL_TOKEN. Run `npx eve link` or export VERCEL_OIDC_TOKEN.',
    });
  }

  const teamId = env.VERCEL_TEAM_ID?.trim();
  const projectId = env.VERCEL_PROJECT_ID?.trim();
  if (!isPlaceholder(teamId) && !isPlaceholder(projectId)) {
    checks.push({
      id: 'vercel-project',
      label: 'Vercel Team & Project Binding',
      severity: 'pass',
      message: `Bound to team "${teamId}" and project "${projectId}".`,
    });
  } else {
    checks.push({
      id: 'vercel-project',
      label: 'Vercel Team & Project Binding',
      severity: 'fail',
      message:
        'Set VERCEL_TEAM_ID and VERCEL_PROJECT_ID (generated automatically by `npx eve link`).',
    });
  }

  const webhookSecret = env.VERCEL_WEBHOOK_SECRET?.trim() ?? '';
  const entropyBits = calculateShannonEntropyBits(webhookSecret);
  if (!webhookSecret || isPlaceholder(webhookSecret)) {
    checks.push({
      id: 'webhook-secret',
      label: 'Vercel Webhook HMAC Secret Entropy',
      severity: 'fail',
      message:
        'Missing VERCEL_WEBHOOK_SECRET. Generate a >=32-char secret (`openssl rand -hex 32`) for x-vercel-signature verification.',
    });
  } else if (webhookSecret.length < 32 || entropyBits < 120) {
    checks.push({
      id: 'webhook-secret',
      label: 'Vercel Webhook HMAC Secret Entropy',
      severity: 'fail',
      message: `VERCEL_WEBHOOK_SECRET is too weak (length=${webhookSecret.length}, entropy=${Math.round(entropyBits)} bits; require >=32 chars and >=120 bits).`,
    });
  } else {
    checks.push({
      id: 'webhook-secret',
      label: 'Vercel Webhook HMAC Secret Entropy',
      severity: 'pass',
      message: `Strong webhook secret configured (length=${webhookSecret.length}, ~${Math.round(entropyBits)} bits entropy).`,
    });
  }

  const factoryKey = env.FACTORY_API_KEY?.trim();
  if (factoryKey && !isPlaceholder(factoryKey)) {
    checks.push({
      id: 'factory-auth',
      label: 'Factory Droid / AI Gateway Credentials',
      severity: 'pass',
      message: 'FACTORY_API_KEY configured for runtime-only sandbox injection.',
    });
  } else if (authMode === 'oidc') {
    checks.push({
      id: 'factory-auth',
      label: 'Factory Droid / AI Gateway Credentials',
      severity: 'warn',
      message:
        'FACTORY_API_KEY unset; relying on Factory Sign in with Vercel AI Gateway via VERCEL_OIDC_TOKEN.',
    });
  } else {
    checks.push({
      id: 'factory-auth',
      label: 'Factory Droid / AI Gateway Credentials',
      severity: 'fail',
      message:
        'Set FACTORY_API_KEY or configure VERCEL_OIDC_TOKEN with Vercel AI Gateway.',
    });
  }

  // Optional channel pair checks
  const slackBot = Boolean(env.SLACK_BOT_TOKEN?.trim());
  const slackSign = Boolean(env.SLACK_SIGNING_SECRET?.trim());
  if (slackBot && slackSign) {
    checks.push({
      id: 'channel-slack',
      label: 'Slack Multiplayer Channel',
      severity: 'pass',
      message: 'SLACK_BOT_TOKEN and SLACK_SIGNING_SECRET are both configured.',
    });
  } else if (slackBot || slackSign) {
    checks.push({
      id: 'channel-slack',
      label: 'Slack Multiplayer Channel',
      severity: 'warn',
      message:
        'Slack channel is partially configured: provide both SLACK_BOT_TOKEN and SLACK_SIGNING_SECRET.',
    });
  }

  const ghConfigured = [
    env.GITHUB_APP_ID,
    env.GITHUB_PRIVATE_KEY,
    env.GITHUB_WEBHOOK_SECRET,
  ].filter((v) => Boolean(v?.trim())).length;
  if (ghConfigured === 3) {
    checks.push({
      id: 'channel-github',
      label: 'GitHub Multiplayer Channel',
      severity: 'pass',
      message: 'GitHub App credentials and webhook secret configured.',
    });
  } else if (ghConfigured > 0) {
    checks.push({
      id: 'channel-github',
      label: 'GitHub Multiplayer Channel',
      severity: 'warn',
      message:
        'GitHub channel is partially configured: set GITHUB_APP_ID, GITHUB_PRIVATE_KEY, and GITHUB_WEBHOOK_SECRET.',
    });
  }

  const linearApi = Boolean(env.LINEAR_API_KEY?.trim());
  const linearSign = Boolean(env.LINEAR_WEBHOOK_SECRET?.trim());
  if (linearApi && linearSign) {
    checks.push({
      id: 'channel-linear',
      label: 'Linear Multiplayer Channel',
      severity: 'pass',
      message: 'LINEAR_API_KEY and LINEAR_WEBHOOK_SECRET configured.',
    });
  } else if (linearApi || linearSign) {
    checks.push({
      id: 'channel-linear',
      label: 'Linear Multiplayer Channel',
      severity: 'warn',
      message:
        'Linear channel is partially configured: provide both LINEAR_API_KEY and LINEAR_WEBHOOK_SECRET.',
    });
  }

  const hasFailures = checks.some((c) => c.severity === 'fail');

  return {
    ok: !hasFailures,
    authMode,
    checks,
    commands: {
      link: 'npx eve link',
      build: 'npx eve build',
      traces:
        'vercel traces config --sample-rate 1.0 --route /eve/v1 --route /.well-known/workflow',
      deploy: 'npx eve deploy',
    },
  };
}

export function formatPreflightHumanOutput(report: SelfHostPreflightReport): string {
  const lines: string[] = [
    'Vesper Native Vercel + Factory Self-Hosting Preflight',
    '=====================================================',
    `Auth mode: ${report.authMode}`,
    '',
  ];

  for (const check of report.checks) {
    const icon =
      check.severity === 'pass'
        ? '[PASS]'
        : check.severity === 'warn'
          ? '[WARN]'
          : '[FAIL]';
    lines.push(`${icon} ${check.label}`);
    lines.push(`       ${check.message}`);
  }

  lines.push(
    '',
    'Next commands (native Vercel + eve 1.0):',
    `  1. ${report.commands.link}`,
    `  2. ${report.commands.build}`,
    `  3. ${report.commands.traces}`,
    `  4. ${report.commands.deploy}`,
  );

  return lines.join('\n');
}

export function runCli(
  argv: ReadonlyArray<string>,
  env: Readonly<Record<string, string | undefined>> = process.env,
): { readonly exitCode: number; readonly output: string } {
  const isCheck = argv.includes('--check');
  const isJson = argv.includes('--json');
  const report = evaluateSelfHostPreflight(env);
  const output = isJson
    ? JSON.stringify(report, null, 2)
    : formatPreflightHumanOutput(report);

  const exitCode = isCheck && !report.ok ? 1 : 0;
  return { exitCode, output };
}

const isEntrypoint =
  process.argv[1] !== undefined &&
  import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href;

if (isEntrypoint) {
  const { exitCode, output } = runCli(process.argv.slice(2));
  process.stdout.write(`${output}\n`);
  process.exit(exitCode);
}
