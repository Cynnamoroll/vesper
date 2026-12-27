import { createHmac } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  approveDurableDemoRun,
  createDemoCheckpointStore,
  getDurableDemoRun,
  listDurableDemoRuns,
  startDurableDemoRun,
  steerDurableDemoRun,
} from '../src/lib/vesper-demo-engine';
import {
  handleVercelDeploymentWebhook,
  handleVercelSandboxWebhook,
} from '../src/lib/webhook-handlers';

const TEST_WEBHOOK_SECRET = 'vesper_test_secret_with_high_entropy_9a8f7c6b5d4e3f2a1b0c';

describe('durable demo run lifecycle & Vercel webhooks', () => {
  let stateDir: string;

  beforeEach(async () => {
    stateDir = await mkdtemp(join(tmpdir(), 'vesper-demo-test-'));
  });

  afterEach(async () => {
    await rm(stateDir, { recursive: true, force: true });
  });

  it('persists paused run to disk, supports steering, and resumes via resumeSession without duplicating steps', async () => {
    const started = await startDurableDemoRun({
      scenario: 'bug-fix',
      autonomy: 'low',
      stateDir,
    });

    expect(started.status).toBe('paused');
    expect(started.eveEvent).toBe('turn.paused');
    expect(started.pendingApproval?.status).toBe('pending');
    expect(started.spans.some((s) => s.name === 'vesper.droid.turn')).toBe(true);
    expect(started.spans.some((s) => s.name.startsWith('vesper.droid.tool.'))).toBe(true);
    expect(started.statusEnvelope).toContain(`[external=eve runId=${started.runId}`);

    // Simulate page reload / fresh server read from disk
    const reloaded = await getDurableDemoRun(started.runId, stateDir);
    expect(reloaded?.runId).toBe(started.runId);
    expect(reloaded?.status).toBe('paused');

    // Append multiplayer steering note
    const steered = await steerDurableDemoRun({
      runId: started.runId,
      channel: 'slack',
      author: 'alice@company.com',
      message: 'Ensure PKCE replay error includes state ID',
      stateDir,
    });
    expect(steered.steeringMessages).toHaveLength(1);

    const initialStepCount = steered.executedSteps.length;
    const completed = await approveDurableDemoRun({
      runId: started.runId,
      decision: 'allow',
      actor: 'alice@company.com',
      stateDir,
    });

    expect(completed.status).toBe('completed');
    expect(completed.eveEvent).toBe('turn.completed');
    expect(completed.resumedFromCheckpoint).toBe(true);
    expect(completed.pendingApproval?.outcome).toBe('proceed_once');
    expect(completed.commitSha).toBeTruthy();
    expect(completed.diff).toContain('takeAtomic');
    expect(completed.executedSteps).toHaveLength(initialStepCount + 1);
    expect(completed.summary).toContain('Ensure PKCE replay error includes state ID');
    expect(completed.statusEnvelope).toContain(`trace=${completed.traceId}`);

    // Idempotent duplicate approval call must not re-run steps
    const secondApprove = await approveDurableDemoRun({
      runId: started.runId,
      decision: 'allow',
      stateDir,
    });
    expect(secondApprove.executedSteps).toEqual(completed.executedSteps);
  });

  it('maps deny decisions to ToolConfirmationOutcome.Cancel', async () => {
    const started = await startDurableDemoRun({
      scenario: 'preview-self-heal',
      stateDir,
    });
    const denied = await approveDurableDemoRun({
      runId: started.runId,
      decision: 'deny',
      stateDir,
    });
    expect(denied.status).toBe('denied');
    expect(denied.pendingApproval?.outcome).toBe('cancel');
    expect(denied.commitSha).toBeNull();
  });

  it('handles Vercel deployment.error webhook with HMAC verification and launches preview-self-heal run', async () => {
    const payload = JSON.stringify({
      id: 'evt_1',
      type: 'deployment.error',
      payload: {
        deployment: { id: 'dpl_broken_99', name: 'vesper-demo' },
        team: { id: 'team_123' },
      },
    });
    const signature = createHmac('sha1', TEST_WEBHOOK_SECRET)
      .update(payload)
      .digest('hex');

    const response = await handleVercelDeploymentWebhook(
      new Request('https://vesper.company.dev/api/webhooks/vercel-deployment', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-vercel-signature': signature,
        },
        body: payload,
      }),
      {
        webhookSecret: TEST_WEBHOOK_SECRET,
        stateDir,
        fetchLogs: async () => [
          { type: 'stdout', text: 'Running "next build"' },
          { type: 'stderr', text: 'src/app/page.tsx:12:3 - error TS2304: Cannot find name Foo' },
        ],
      },
    );

    expect(response.status).toBe(202);
    const body = (await response.json()) as {
      ok: boolean;
      action: string;
      run: { runId: string; scenario: string; status: string };
    };
    expect(body.ok).toBe(true);
    expect(body.action).toBe('started_preview_self_heal');
    expect(body.run.scenario).toBe('preview-self-heal');
    expect(body.run.status).toBe('paused');

    const allRuns = await listDurableDemoRuns(stateDir);
    expect(allRuns.some((r) => r.runId === body.run.runId)).toBe(true);
  });

  it('rejects unsigned Vercel deployment webhooks with 401', async () => {
    const response = await handleVercelDeploymentWebhook(
      new Request('https://vesper.company.dev/api/webhooks/vercel-deployment', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          type: 'deployment.error',
          payload: { deployment: { id: 'dpl_1' } },
        }),
      }),
      { webhookSecret: TEST_WEBHOOK_SECRET, stateDir },
    );
    expect(response.status).toBe(401);
  });

  it('handles sandbox.session.expiring webhook and hibernates persisted checkpoint', async () => {
    const started = await startDurableDemoRun({ scenario: 'bug-fix', stateDir });
    const payload = JSON.stringify({
      id: 'evt_sbx_1',
      type: 'sandbox.session.expiring',
      payload: {
        sandboxId: started.sandboxId,
        sessionId: started.sessionId,
        stepKey: started.stepKey,
        runId: started.runId,
      },
    });
    const sig = createHmac('sha256', TEST_WEBHOOK_SECRET)
      .update(payload)
      .digest('hex');

    const response = await handleVercelSandboxWebhook(
      new Request('https://vesper.company.dev/api/webhooks/vercel-sandbox', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-vercel-signature': `sha256=${sig}`,
        },
        body: payload,
      }),
      {
        webhookSecret: TEST_WEBHOOK_SECRET,
        checkpointStore: createDemoCheckpointStore(stateDir),
      },
    );

    expect(response.status).toBe(200);
    const data = (await response.json()) as { ok: boolean; action: string };
    expect(data.ok).toBe(true);
    expect(data.action).toBe('hibernated');

    const refreshed = await getDurableDemoRun(started.runId, stateDir);
    expect(refreshed?.status).toBe('hibernated');
  });
});
