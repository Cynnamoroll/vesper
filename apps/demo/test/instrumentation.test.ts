import { beforeEach, describe, expect, it, vi } from 'vitest';

const { registerOTelMock } = vi.hoisted(() => ({
  registerOTelMock: vi.fn(),
}));

vi.mock('@vercel/otel', () => ({
  registerOTel: registerOTelMock,
}));

import agentRunsInstrumentation from '../agent/instrumentation/agent-runs';
import { register } from '../src/instrumentation';

describe('Vercel OpenTelemetry & eve Agent Runs instrumentation', () => {
  beforeEach(() => {
    registerOTelMock.mockClear();
  });

  it('calls registerOTel with the vesper-demo service name in register()', () => {
    register();

    expect(registerOTelMock).toHaveBeenCalledTimes(1);
    expect(registerOTelMock).toHaveBeenCalledWith({
      serviceName: 'vesper-demo',
    });
  });

  it('exports a configured eve Agent Runs instrumentation provider', () => {
    expect(agentRunsInstrumentation).toBeDefined();
    expect(typeof agentRunsInstrumentation).toBe('object');
  });
});
