import { describe, expect, it } from 'vitest';
import {
  approveSimulatedRun,
  createSeededSimulatorRuns,
  createSimulatedRun,
  steerSimulatedRun,
} from '../src/lib/simulator-engine';

describe('client-side workbench simulator engine', () => {
  it('seeds two pre-populated paused repository scenarios with diffs, spans, and approval gates', () => {
    const seeded = createSeededSimulatorRuns();
    expect(seeded).toHaveLength(2);

    const [pkce, heal] = seeded;
    expect(pkce?.title).toContain('acme/auth-service');
    expect(pkce?.status).toBe('paused');
    expect(pkce?.pendingApproval?.actionCommand).toContain('git push origin fix/pkce-race');
    expect(pkce?.spans.length).toBeGreaterThanOrEqual(4);

    expect(heal?.title).toContain('acme/vesper-web');
    expect(heal?.status).toBe('paused');
    expect(heal?.pendingApproval?.actionCommand).toContain('apply_migration');
    expect(heal?.spans.some((s) => s.name === 'vesper.droid.tool.FetchVercelLogs')).toBe(true);
  });

  it('simulates Approve Once resume with pre-determined final diff, commit SHA, and resumed OTel spans', () => {
    const run = createSimulatedRun({ scenario: 'bug-fix' });
    const completed = approveSimulatedRun(run, {
      decision: 'allow',
      actor: 'alice@acme.dev',
    });

    expect(completed.status).toBe('completed');
    expect(completed.eveEvent).toBe('turn.completed');
    expect(completed.resumedFromCheckpoint).toBe(true);
    expect(completed.pendingApproval?.outcome).toBe('proceed_once');
    expect(completed.commitSha).toBeTruthy();
    expect(completed.diff).toContain('test/auth/pkce.test.ts');
    expect(completed.statusEnvelope).toContain('status=completed]');
    expect(completed.spans.some((s) => s.phase === 'resumed')).toBe(true);
  });

  it('simulates Deny mapping to cancel without mutating commitSha and preserves local patch', () => {
    const run = createSimulatedRun({ scenario: 'preview-self-heal' });
    const denied = approveSimulatedRun(run, {
      decision: 'deny',
      actor: 'bob@acme.dev',
    });

    expect(denied.status).toBe('denied');
    expect(denied.eveEvent).toBe('turn.denied');
    expect(denied.pendingApproval?.outcome).toBe('cancel');
    expect(denied.commitSha).toBeNull();
    expect(denied.diff).toBe(run.diff);
    expect(denied.statusEnvelope).toContain('status=failed]');
  });

  it('appends thread steering messages locally without network calls', () => {
    const run = createSimulatedRun({ scenario: 'bug-fix' });
    const steered = steerSimulatedRun(run, {
      message: 'Verify concurrent callback unit test passes',
      channel: 'linear',
      author: 'carol@acme.dev',
    });

    expect(steered.steeringMessages).toHaveLength(1);
    expect(steered.steeringMessages[0]?.channel).toBe('linear');
    expect(steered.steeringMessages[0]?.message).toBe(
      'Verify concurrent callback unit test passes',
    );
  });
});
