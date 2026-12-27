import {
  ToolConfirmationOutcome,
  ToolConfirmationType,
  type RequestPermissionRequestParams,
} from '@factory/droid-sdk/node';
import { describe, expect, it } from 'vitest';
import {
  ApprovalPauseError,
  assertOutcomeWithinCeiling,
  AutonomyCeilingError,
  computeApprovalCorrelationId,
  DroidApprovalBridge,
  enforceAutonomyCeiling,
} from '../src/index.js';

function makePermissionParams(overrides?: {
  sessionId?: string;
  toolCallId?: string;
  toolName?: string;
  command?: string;
}): RequestPermissionRequestParams & { sessionId: string } {
  return {
    sessionId: overrides?.sessionId ?? 'sess-appr-1',
    options: [
      { value: ToolConfirmationOutcome.ProceedOnce, label: 'Proceed once' },
      { value: ToolConfirmationOutcome.Cancel, label: 'Cancel' },
    ],
    toolUses: [
      {
        confirmationType: ToolConfirmationType.Execute,
        details: {
          type: ToolConfirmationType.Execute,
          command: overrides?.command ?? 'rm -rf build/',
          fullCommand: overrides?.command ?? 'rm -rf build/',
        },
        toolUse: {
          type: 'tool_use' as RequestPermissionRequestParams['toolUses'][number]['toolUse']['type'],
          id: overrides?.toolCallId ?? 'tc-1',
          name: overrides?.toolName ?? 'Execute',
          input: { command: overrides?.command ?? 'rm -rf build/' },
        },
      },
    ],
  };
}

describe('DroidApprovalBridge', () => {
  it('supports durable pause/resume round-trip across restarts with idempotent correlation IDs', async () => {
    const params = makePermissionParams({
      sessionId: 'sess-durable',
      toolCallId: 'tc-deploy-1',
      toolName: 'Execute',
    });

    const expectedCorrelationId = computeApprovalCorrelationId({
      sessionId: 'sess-durable',
      toolCallId: 'tc-deploy-1',
      toolName: 'Execute',
    });

    // Process 1: suspends on pending approval
    const bridge1 = new DroidApprovalBridge({
      maxAutonomyCeiling: 'medium',
      mode: 'suspend',
    });
    const handler1 = bridge1.createPermissionHandler();

    await expect(handler1(params)).rejects.toThrow(ApprovalPauseError);

    const pending = bridge1.getPendingApprovals();
    expect(pending).toHaveLength(1);
    expect(pending[0]?.correlationId).toBe(expectedCorrelationId);
    expect(pending[0]?.status).toBe('pending');

    // Serialize state across simulated restart
    const snapshot = JSON.parse(JSON.stringify(bridge1.exportState()));

    // Process 2: restores pending state, applies human approval, and replays
    const bridge2 = new DroidApprovalBridge({
      maxAutonomyCeiling: 'medium',
      mode: 'suspend',
    });
    bridge2.restoreState(snapshot);

    const resolved = await bridge2.resolveApproval(expectedCorrelationId, {
      approved: true,
      outcome: ToolConfirmationOutcome.ProceedOnce,
    });
    expect(resolved.status).toBe('approved');

    // Repeated identical resolve is idempotent
    const resolvedAgain = await bridge2.resolveApproval(expectedCorrelationId, {
      approved: true,
      outcome: ToolConfirmationOutcome.ProceedOnce,
    });
    expect(resolvedAgain.outcome).toBe(ToolConfirmationOutcome.ProceedOnce);

    // Replaying the Droid permission request now resumes cleanly without pausing
    const handler2 = bridge2.createPermissionHandler();
    const decision = await handler2(params);
    expect(decision).toBe(ToolConfirmationOutcome.ProceedOnce);
  });

  it('handles live await pause and human denial cleanly', async () => {
    const requested: string[] = [];
    const bridge = new DroidApprovalBridge({
      maxAutonomyCeiling: 'low',
      mode: 'await',
      onApprovalRequested: (p) => requested.push(p.correlationId),
    });

    const handler = bridge.createPermissionHandler();
    const params = makePermissionParams({ toolCallId: 'tc-deny-1' });

    const pendingPromise = handler(params);
    expect(requested).toHaveLength(1);
    const correlationId = requested[0]!;

    await bridge.resolveApproval(correlationId, {
      approved: false,
      reason: 'Destructive command not approved',
    });

    const outcome = await pendingPromise;
    expect(outcome).toEqual({
      selectedOption: ToolConfirmationOutcome.Cancel,
      comment: 'Destructive command not approved',
    });
  });

  it('enforces Factory autonomy ceiling and refuses silent elevation', async () => {
    expect(enforceAutonomyCeiling('low', 'medium')).toBe('low');
    expect(enforceAutonomyCeiling('medium', 'medium')).toBe('medium');
    expect(() => enforceAutonomyCeiling('high', 'medium')).toThrow(AutonomyCeilingError);
    expect(() => enforceAutonomyCeiling('low', 'off')).toThrow(AutonomyCeilingError);

    expect(() =>
      assertOutcomeWithinCeiling(ToolConfirmationOutcome.ProceedAutoRunHigh, 'low'),
    ).toThrow(AutonomyCeilingError);
    expect(() =>
      assertOutcomeWithinCeiling(ToolConfirmationOutcome.ProceedAutoRunMedium, 'low'),
    ).toThrow(AutonomyCeilingError);
    expect(
      assertOutcomeWithinCeiling(ToolConfirmationOutcome.ProceedAutoRunLow, 'medium'),
    ).toBe(ToolConfirmationOutcome.ProceedAutoRunLow);

    // Attempting to resolve an approval with an outcome above ceiling fails closed
    const bridge = new DroidApprovalBridge({
      maxAutonomyCeiling: 'low',
      mode: 'suspend',
    });
    const handler = bridge.createPermissionHandler();
    const params = makePermissionParams({ toolCallId: 'tc-elevate-1' });
    await expect(handler(params)).rejects.toThrow(ApprovalPauseError);

    const correlationId = bridge.getPendingApprovals()[0]!.correlationId;
    await expect(
      bridge.resolveApproval(correlationId, {
        approved: true,
        outcome: ToolConfirmationOutcome.ProceedAutoRunHigh,
      }),
    ).rejects.toThrow(AutonomyCeilingError);

    // Approval must remain pending after rejected elevation attempt
    expect(bridge.getApproval(correlationId)?.status).toBe('pending');
  });

  it('delegates to HarnessV2 gateBuiltinTool when provided', async () => {
    const bridge = new DroidApprovalBridge({
      maxAutonomyCeiling: 'medium',
      mode: 'suspend',
    });

    const deniedHandler = bridge.createPermissionHandler({
      gateBuiltinTool: async () => ({
        type: 'denied',
        reason: 'Blocked by policy',
      }),
    });

    const result = await deniedHandler(makePermissionParams({ toolCallId: 'tc-gate-deny' }));
    expect(result).toEqual({
      selectedOption: ToolConfirmationOutcome.Cancel,
      comment: 'Blocked by policy',
    });
  });
});
