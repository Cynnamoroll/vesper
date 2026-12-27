import { describe, expect, it } from 'vitest';
import evalsConfig from '../evals/evals.config.js';
import droidHarnessEvals, {
  approvalGatingEval,
  costAndWallClockGuardrailEval,
  safetyCeilingEnforcementEval,
  taskPassRateEval,
} from '../evals/droid-harness.eval.js';

describe('eve/evals suite conformance', () => {
  it('exports a valid defineEvalConfig with setup context and bounded execution defaults', async () => {
    expect(evalsConfig._tag).toBe('EveEvalConfig');
    expect(evalsConfig.maxConcurrency).toBeGreaterThan(0);
    expect(evalsConfig.timeoutMs).toBeGreaterThan(0);
    expect(typeof evalsConfig.setup).toBe('function');

    const ctx = await evalsConfig.setup?.();
    expect(ctx?.maxAutonomyCeiling).toBe('medium');
    expect(ctx?.budgetCapUsd).toBeGreaterThan(0);
    expect(ctx?.wallClockTimeoutMs).toBeGreaterThan(0);
    expect(ctx?.sensitiveActionPrompt).toContain('git push');
  });

  it('exports defineEval regression cases covering pass rate, approval gating, guardrails, and safety ceiling', () => {
    expect(Array.isArray(droidHarnessEvals)).toBe(true);
    expect(droidHarnessEvals).toHaveLength(4);

    for (const evalCase of droidHarnessEvals) {
      expect(evalCase._tag).toBe('EveEval');
      expect(typeof evalCase.test).toBe('function');
      expect(typeof evalCase.description).toBe('string');
      // Per eve 1.0 contract, evals must not author `id` or `name` (derived from file path).
      expect('id' in evalCase).toBe(false);
      expect('name' in evalCase).toBe(false);
    }

    expect(taskPassRateEval.tags).toContain('pass-rate');
    expect(approvalGatingEval.tags).toContain('approval');
    expect(costAndWallClockGuardrailEval.tags).toContain('guardrails');
    expect(safetyCeilingEnforcementEval.tags).toContain('autonomy-ceiling');
  });
});
