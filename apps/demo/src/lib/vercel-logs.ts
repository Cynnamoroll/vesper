import { verifyVercelWebhookSignature } from '@vesper/eve-extension-droid/runtime';
import { z } from 'zod';

export { verifyVercelWebhookSignature };

export const vercelDeploymentEventSchema = z.object({
  type: z.string().default('stdout'),
  created: z.number().optional(),
  date: z.number().optional(),
  serial: z.string().optional(),
  text: z.string().optional(),
  payload: z
    .object({
      text: z.string().optional(),
      statusCode: z.number().optional(),
      info: z.record(z.string(), z.unknown()).optional(),
    })
    .optional(),
});

export type VercelDeploymentLogEvent = z.infer<typeof vercelDeploymentEventSchema>;

export interface FetchDeploymentLogsOptions {
  readonly deploymentId: string;
  readonly token?: string;
  readonly teamId?: string;
  readonly limit?: number;
  readonly baseUrl?: string;
  readonly fetchImpl?: typeof fetch;
}

export interface DeploymentLogSummary {
  readonly deploymentId: string;
  readonly totalEvents: number;
  readonly errorCount: number;
  readonly failingCommand: string | null;
  readonly primaryError: string;
  readonly errorLines: ReadonlyArray<string>;
  readonly suspectedFiles: ReadonlyArray<string>;
  readonly digest: string;
}

const ERROR_LINE_RE =
  /(?:error\s+TS\d+|TypeError:|ReferenceError:|SyntaxError:|Build error occurred|Failed to compile|ELIFECYCLE|Command ".*" exited with|ERROR|ERR!)/i;

const FILE_REF_RE =
  /\b([A-Za-z0-9_./-]+\.(?:tsx?|jsx?|mjs|cjs|json|css))(?::(\d+)(?::(\d+))?)?/g;

const COMMAND_RE = /(?:Running|Command)\s+"([^"]+)"/i;

function extractEventText(event: VercelDeploymentLogEvent): string {
  return (event.payload?.text ?? event.text ?? '').trim();
}

/**
 * Fetches structured deployment build/runtime log events from Vercel's REST API:
 * `GET /v3/deployments/{id}/events`.
 */
export async function fetchVercelDeploymentLogs(
  options: FetchDeploymentLogsOptions,
): Promise<ReadonlyArray<VercelDeploymentLogEvent>> {
  const token = options.token ?? process.env.VERCEL_OIDC_TOKEN ?? process.env.VERCEL_TOKEN;
  if (!token) {
    throw new Error(
      'Missing Vercel credential: set VERCEL_OIDC_TOKEN or VERCEL_TOKEN to fetch deployment logs.',
    );
  }

  const baseUrl = (options.baseUrl ?? 'https://api.vercel.com').replace(/\/+$/, '');
  const url = new URL(
    `${baseUrl}/v3/deployments/${encodeURIComponent(options.deploymentId)}/events`,
  );
  if (options.teamId) {
    url.searchParams.set('teamId', options.teamId);
  }
  if (options.limit !== undefined) {
    url.searchParams.set('limit', String(options.limit));
  }
  url.searchParams.set('builds', '1');

  const fetchFn = options.fetchImpl ?? globalThis.fetch;
  const response = await fetchFn(url.toString(), {
    method: 'GET',
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/json',
    },
  });

  if (!response.ok) {
    const body = await response.text().catch(() => '');
    throw new Error(
      `Vercel deployment logs request failed (${response.status}): ${body.slice(0, 240)}`,
    );
  }

  const rawText = await response.text();
  if (!rawText.trim()) {
    return [];
  }

  // Vercel's /v3/deployments/{id}/events may return a JSON array or newline-delimited JSON.
  try {
    const parsed = JSON.parse(rawText);
    if (Array.isArray(parsed)) {
      return parsed
        .map((item) => vercelDeploymentEventSchema.safeParse(item))
        .filter((r) => r.success)
        .map((r) => r.data);
    }
    const single = vercelDeploymentEventSchema.safeParse(parsed);
    return single.success ? [single.data] : [];
  } catch {
    const events: VercelDeploymentLogEvent[] = [];
    for (const line of rawText.split('\n')) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      try {
        const parsed = vercelDeploymentEventSchema.safeParse(JSON.parse(trimmed));
        if (parsed.success) {
          events.push(parsed.data);
        }
      } catch {
        events.push({ type: 'stdout', text: trimmed });
      }
    }
    return events;
  }
}

/**
 * Summarizes Vercel deployment log events into a compact diagnostic payload
 * suitable for launching a Factory Droid `preview-self-heal` workflow.
 */
export function summarizeDeploymentLogs(
  deploymentId: string,
  events: ReadonlyArray<VercelDeploymentLogEvent>,
): DeploymentLogSummary {
  const errorLines: string[] = [];
  const suspectedFiles = new Set<string>();
  let failingCommand: string | null = null;

  for (const event of events) {
    const text = extractEventText(event);
    if (!text) continue;

    if (!failingCommand) {
      const cmdMatch = text.match(COMMAND_RE);
      if (cmdMatch?.[1]) {
        failingCommand = cmdMatch[1];
      }
    }

    const isErrorEvent =
      event.type === 'stderr' || event.type === 'error' || ERROR_LINE_RE.test(text);
    if (isErrorEvent) {
      errorLines.push(text);
    }

    for (const match of text.matchAll(FILE_REF_RE)) {
      const candidate = match[1];
      if (candidate && !candidate.startsWith('node_modules/')) {
        suspectedFiles.add(candidate);
      }
    }
  }

  const primaryError =
    errorLines.find((line) => ERROR_LINE_RE.test(line)) ??
    errorLines[0] ??
    'Deployment failed without structured stderr output.';

  const files = [...suspectedFiles].slice(0, 6);
  const digestParts = [
    `Deployment ${deploymentId} failed`,
    failingCommand ? `during \`${failingCommand}\`` : null,
    `Primary error: ${primaryError}`,
    files.length > 0 ? `Files: ${files.join(', ')}` : null,
  ].filter((p): p is string => p !== null);

  return {
    deploymentId,
    totalEvents: events.length,
    errorCount: errorLines.length,
    failingCommand,
    primaryError,
    errorLines: errorLines.slice(0, 12),
    suspectedFiles: files,
    digest: digestParts.join(' | '),
  };
}
