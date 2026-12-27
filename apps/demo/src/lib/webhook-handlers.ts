import { NextResponse } from 'next/server';
import {
  handleSandboxExpiringWebhook,
  type DroidCheckpointStore,
} from '@vesper/eve-extension-droid/runtime';
import { z } from 'zod';
import {
  fetchVercelDeploymentLogs,
  summarizeDeploymentLogs,
  verifyVercelWebhookSignature,
  type VercelDeploymentLogEvent,
} from './vercel-logs';
import {
  createDemoCheckpointStore,
  startDurableDemoRun,
} from './vesper-demo-engine';

const vercelDeploymentWebhookSchema = z.object({
  id: z.string().optional(),
  type: z.enum(['deployment.error', 'deployment.succeeded']),
  createdAt: z.union([z.number(), z.string()]).optional(),
  payload: z.object({
    deployment: z.object({
      id: z.string().min(1),
      name: z.string().optional(),
      url: z.string().optional(),
      meta: z.record(z.string(), z.unknown()).optional(),
    }),
    team: z.object({ id: z.string().optional() }).optional(),
    project: z.object({ id: z.string().optional() }).optional(),
    logs: z.array(z.object({ type: z.string().default('stderr'), text: z.string() })).optional(),
  }),
});

export interface DeploymentWebhookDeps {
  readonly webhookSecret?: string;
  readonly fetchLogs?: (
    deploymentId: string,
    teamId?: string,
  ) => Promise<ReadonlyArray<VercelDeploymentLogEvent>>;
  readonly stateDir?: string;
}

export async function handleVercelDeploymentWebhook(
  request: Request,
  deps: DeploymentWebhookDeps = {},
): Promise<Response> {
  const secret = deps.webhookSecret ?? process.env.VERCEL_WEBHOOK_SECRET ?? '';
  if (!secret) {
    return NextResponse.json(
      { error: 'VERCEL_WEBHOOK_SECRET is not configured.' },
      { status: 500 },
    );
  }

  const rawBody = await request.text();
  const sig = verifyVercelWebhookSignature(
    rawBody,
    request.headers.get('x-vercel-signature'),
    secret,
  );
  if (!sig.valid) {
    return NextResponse.json(
      { error: 'Invalid or missing x-vercel-signature header.' },
      { status: 401 },
    );
  }

  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(rawBody);
  } catch {
    return NextResponse.json({ error: 'Malformed JSON payload.' }, { status: 400 });
  }

  const parsed = vercelDeploymentWebhookSchema.safeParse(parsedJson);
  if (!parsed.success) {
    return NextResponse.json(
      {
        error: 'Unsupported or invalid Vercel deployment webhook payload.',
        issues: parsed.error.issues,
      },
      { status: 400 },
    );
  }

  const event = parsed.data;
  const deploymentId = event.payload.deployment.id;

  if (event.type === 'deployment.succeeded') {
    return NextResponse.json({
      ok: true,
      action: 'ignored_succeeded',
      deploymentId,
      signatureAlgorithm: sig.algorithm,
    });
  }

  let logEvents: ReadonlyArray<VercelDeploymentLogEvent> = event.payload.logs ?? [];
  if (logEvents.length === 0) {
    try {
      logEvents = deps.fetchLogs
        ? await deps.fetchLogs(deploymentId, event.payload.team?.id)
        : await fetchVercelDeploymentLogs({
            deploymentId,
            teamId: event.payload.team?.id ?? process.env.VERCEL_TEAM_ID,
          });
    } catch {
      logEvents = [
        {
          type: 'stderr',
          text: `Vercel deployment ${deploymentId} emitted deployment.error (log fetch fallback).`,
        },
      ];
    }
  }

  const logSummary = summarizeDeploymentLogs(deploymentId, logEvents);
  const run = await startDurableDemoRun({
    scenario: 'preview-self-heal',
    deploymentId,
    prompt: `Self-heal failing Vercel preview deployment ${deploymentId}. ${logSummary.digest}`,
    stateDir: deps.stateDir,
  });

  return NextResponse.json(
    {
      ok: true,
      action: 'started_preview_self_heal',
      deploymentId,
      signatureAlgorithm: sig.algorithm,
      logSummary,
      run,
    },
    { status: 202 },
  );
}

export interface SandboxWebhookDeps {
  readonly webhookSecret?: string;
  readonly checkpointStore?: DroidCheckpointStore;
}

export async function handleVercelSandboxWebhook(
  request: Request,
  deps: SandboxWebhookDeps = {},
): Promise<Response> {
  const webhookSecret = deps.webhookSecret ?? process.env.VERCEL_WEBHOOK_SECRET ?? '';
  if (!webhookSecret) {
    return NextResponse.json(
      { error: 'VERCEL_WEBHOOK_SECRET is not configured.' },
      { status: 500 },
    );
  }

  const checkpointStore = deps.checkpointStore ?? createDemoCheckpointStore();
  const result = await handleSandboxExpiringWebhook(request, {
    webhookSecret,
    checkpointStore,
  });

  return NextResponse.json(result, { status: result.httpStatus });
}
