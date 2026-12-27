import { agentRuns } from 'eve/instrumentation/otel';

export default agentRuns({
  exportPolicy: {
    span: () => ({ emit: true }),
    attribute: ({ key }) =>
      /api[_-]?key|secret|token|authorization/i.test(key)
        ? { emit: false }
        : { emit: true },
  },
});
