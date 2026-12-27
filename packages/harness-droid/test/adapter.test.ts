import type {
  HarnessV2DriveContext,
  HarnessV2Effect,
  HarnessV2EffectContext,
  HarnessV2EffectOutput,
  HarnessV2FinishReason,
  HarnessV2Log,
  HarnessV2LogAdapterEvent,
  HarnessV2LogEffectAttempt,
  HarnessV2LogSubmissionEvent,
  HarnessV2LogTurn,
  HarnessV2Metadata,
  HarnessV2Store,
  HarnessV2StoreValue,
  HarnessV2StreamPart,
  HarnessV2Usage,
} from '@ai-sdk/harness';
import type { SerializableValue } from '@ai-sdk/provider';
import {
  InMemorySpanExporter,
  SimpleSpanProcessor,
  TracerProvider,
} from '@opentelemetry/sdk-trace';
import { describe, expect, it, vi } from 'vitest';
import {
  assertFactoryProjectRulesPreserved,
  AutonomyCeilingError,
  createDroidHarness,
  createDroidHarnessSandboxTemplate,
  droid,
  type DroidCreateSessionRequest,
  type DroidDurableSessionState,
  type DroidEventInput,
  type DroidResumeSessionRequest,
  type DroidSandboxRunner,
  type DroidSessionFactory,
  type DroidSessionLike,
} from '../src/index.js';

interface TestDriveHarness {
  readonly context: HarnessV2DriveContext;
  readonly emittedParts: HarnessV2StreamPart[];
  readonly adapterEvents: HarnessV2LogAdapterEvent[];
  readonly finishedSteps: Array<{
    readonly stepNumber: number;
    readonly finishReason: HarnessV2FinishReason;
    readonly usage: HarnessV2Usage;
    readonly harnessMetadata?: HarnessV2Metadata;
  }>;
  readonly finishedTurns: Array<{
    readonly finishReason: HarnessV2FinishReason;
    readonly totalUsage: HarnessV2Usage;
    readonly harnessMetadata?: HarnessV2Metadata;
    readonly error?: { readonly message: string };
  }>;
  readonly storeMap: Map<string, HarnessV2StoreValue>;
  readonly stopController: AbortController;
  readonly yieldController: AbortController;
  pushPrompt(prompt: string, options?: { model?: string; instructions?: string }): void;
}

function createMemoryStore(
  initial = new Map<string, HarnessV2StoreValue>(),
): { readonly store: HarnessV2Store; readonly map: Map<string, HarnessV2StoreValue> } {
  const store: HarnessV2Store = {
    get<T extends HarnessV2StoreValue = HarnessV2StoreValue>({ key }: { readonly key: string }) {
      return initial.get(key) as T | undefined;
    },
    async set({ key, value }: { readonly key: string; readonly value: HarnessV2StoreValue }) {
      initial.set(key, value);
    },
    async delete({ key }: { readonly key: string }) {
      initial.delete(key);
    },
    keys(options?: { readonly prefix?: string }) {
      const all = [...initial.keys()];
      return options?.prefix ? all.filter((k) => k.startsWith(options.prefix!)) : all;
    },
  };
  return { store, map: initial };
}

function createTestDriveContext(
  existingStoreMap?: Map<string, HarnessV2StoreValue>,
): TestDriveHarness {
  const submissions: HarnessV2LogSubmissionEvent[] = [];
  const deliveredIds = new Set<string>();
  const adapterEvents: HarnessV2LogAdapterEvent[] = [];
  const effects = new Map<string, HarnessV2LogEffectAttempt>();
  const turns: HarnessV2LogTurn[] = [];
  const listeners = new Set<() => void>();
  const emittedParts: HarnessV2StreamPart[] = [];
  const finishedSteps: TestDriveHarness['finishedSteps'] = [];
  const finishedTurns: TestDriveHarness['finishedTurns'] = [];
  const stopController = new AbortController();
  const yieldController = new AbortController();
  const { store, map: storeMap } = createMemoryStore(existingStoreMap);
  let submissionCounter = 0;

  const log: HarnessV2Log = {
    async append(event) {
      adapterEvents.push(event);
      return true;
    },
    onAppend(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    getSubmissions: () => [...submissions],
    getUndeliveredSubmissions: () =>
      submissions.filter((s) => !deliveredIds.has(s.id)),
    getEffect: ({ key }) => effects.get(key),
    getEffects: (opts) =>
      [...effects.values()].filter((e) =>
        opts?.keyPrefix ? e.start.data.key.startsWith(opts.keyPrefix) : true,
      ),
    getLatestTurn: () => turns[turns.length - 1],
    getCurrentTurn: () => {
      const latest = turns[turns.length - 1];
      return latest && !latest.finish ? latest : undefined;
    },
    getTurns: () => [...turns],
    getAdapterEvents: (opts) =>
      opts?.type
        ? adapterEvents.filter((e) => e.type === opts.type)
        : [...adapterEvents],
  };

  const context: HarnessV2DriveContext = {
    log,
    store,
    authentication: async () => ({
      mode: 'direct',
      provider: 'factory',
      apiKey: 'fk-test-runtime-key',
      env: { FACTORY_API_KEY: 'fk-test-runtime-key' },
    }),
    effect: async <T extends SerializableValue = SerializableValue>(
      options: Parameters<HarnessV2DriveContext['effect']>[0],
    ): Promise<HarnessV2EffectOutput<T>> => {
      for (const id of options.deliveredSubmissionIds ?? []) {
        deliveredIds.add(id);
      }
      const startId = `start-${options.key}`;
      const effectDef: Omit<HarnessV2Effect, 'output'> = {
        key: options.key,
        attempt: 1,
        name: options.name,
        replay: options.replay,
        input: options.input,
        deliveredSubmissionIds: options.deliveredSubmissionIds ?? [],
      };
      const effectContext: HarnessV2EffectContext = {
        abortSignal: stopController.signal,
        startId,
        emit(part) {
          emittedParts.push(part);
        },
      };
      try {
        const res = await (options.fn(effectContext) as PromiseLike<T>);
        const output: HarnessV2EffectOutput<T> = { type: 'result', value: res };
        effects.set(options.key, {
          start: { type: 'effect-start', id: startId, data: effectDef },
          end: {
            type: 'effect-end',
            id: `end-${options.key}`,
            data: { startId, output },
          },
        });
        return output;
      } catch (err) {
        if (err instanceof Error && err.name === 'HarnessCancellationError') {
          return { type: 'interrupted', retryable: options.replay === 'safe' };
        }
        return {
          type: 'error',
          error: { message: err instanceof Error ? err.message : String(err) },
        };
      }
    },
    executeHostTool: async () => ({ type: 'denied', reason: 'not used' }),
    executeBuiltinTool: async () => ({ type: 'denied', reason: 'not used' }),
    executeMcpTool: async () => ({ type: 'denied', reason: 'not used' }),
    gateBuiltinTool: async () => ({
      type: 'approved',
      partial: async () => {},
      result: async () => {},
      error: async () => {},
    }),
    sandbox: async () => {
      throw new Error('No live sandbox in unit test');
    },
    trustPolicy: {
      workDirAgentInstructions: true,
      workDirAgentSkills: true,
      workDirHarnessSettings: true,
    },
    finishStep: async (step) => {
      finishedSteps.push(step);
    },
    finishTurn: async (turn) => {
      finishedTurns.push(turn);
      turns.push({
        submissions: [...submissions],
        finish: {
          type: 'finish-turn',
          id: `finish-${turns.length}`,
          data: {
            turnId: `turn-${turns.length}`,
            finishReason: turn.finishReason,
            totalUsage: turn.totalUsage,
            harnessMetadata: turn.harnessMetadata,
          },
        },
      });
    },
    unsafeEmit: (part) => {
      emittedParts.push(part);
    },
    stopAbortSignal: stopController.signal,
    yieldAbortSignal: yieldController.signal,
  };

  return {
    context,
    emittedParts,
    adapterEvents,
    finishedSteps,
    finishedTurns,
    storeMap,
    stopController,
    yieldController,
    pushPrompt(prompt, options) {
      submissions.push({
        type: 'submission',
        id: `sub-${++submissionCounter}`,
        data: {
          type: 'prompt',
          message: { content: prompt },
          settings: {
            model: options?.model,
            instructions: options?.instructions,
            skills: [],
            activeTools: [],
          },
        },
      });
    },
  };
}

function createFakeSandboxRunner(options?: {
  commitSha?: string;
  diff?: string;
}): DroidSandboxRunner {
  return {
    id: 'sbx-test-123',
    defaultWorkingDirectory: '/workspace/repo',
    setNetworkPolicy: vi.fn(async () => {}),
    addRequestTransformations: vi.fn(async () => {}),
    run: vi.fn(async ({ command }) => {
      if (command.includes('git rev-parse HEAD')) {
        return { exitCode: 0, stdout: `${options?.commitSha ?? 'abc123def456'}\n`, stderr: '' };
      }
      if (command.includes('git diff HEAD')) {
        return { exitCode: 0, stdout: options?.diff ?? 'diff --git a/a.ts b/a.ts\n+const x = 1;\n', stderr: '' };
      }
      return { exitCode: 0, stdout: '', stderr: '' };
    }),
  };
}

describe('@vesper/harness-droid adapter', () => {
  it('satisfies HarnessV2 contract and builds a compatible sandbox template', async () => {
    expect(droid.specificationVersion).toBe('harness-v2');
    expect(droid.harnessId).toBe('droid');
    expect(droid.capabilities.structuredOutput).toBe(true);
    expect(droid.capabilities.manualCompaction).toBe(true);
    expect(droid.builtinTools.Read.type).toBe('harness-builtin');
    expect(droid.builtinTools.Execute.canonicalTool?.kind).toBe('shell');
    expect(droid.builtinTools.askUserQuestions.type).toBe('harness-builtin');

    const template = await createDroidHarnessSandboxTemplate(droid);
    expect(template).toBeDefined();
    expect(template?.identity).toBeTruthy();
  });

  it('creates a durable session on first turn and resumes it on subsequent turns', async () => {
    const createCalls: DroidCreateSessionRequest[] = [];
    const resumeCalls: Array<{ sessionId: string; opts?: DroidResumeSessionRequest }> = [];
    const detachSpy = vi.fn(async () => {});

    const makeSession = (id: string, reply: string): DroidSessionLike => ({
      id,
      cwd: '/workspace/repo',
      async *stream(): AsyncIterable<DroidEventInput> {
        yield {
          type: 'assistant_text_delta',
          messageId: 'm1',
          blockIndex: 0,
          text: reply,
        };
        yield {
          type: 'assistant_text_complete',
          messageId: 'm1',
          blockIndex: 0,
        };
        yield {
          type: 'completion',
          stopReason: 'completed',
          tokenUsage: {
            inputTokens: 120,
            outputTokens: 45,
            cacheCreationTokens: 0,
            cacheReadTokens: 10,
            thinkingTokens: 0,
          },
        };
      },
      interrupt: vi.fn(async () => {}),
      detach: detachSpy,
      close: vi.fn(async () => {}),
    });

    const sessionFactory: DroidSessionFactory = {
      async createSession(req) {
        createCalls.push(req);
        return makeSession('droid-sess-001', 'First turn done');
      },
      async resumeSession(sessionId, opts) {
        resumeCalls.push({ sessionId, opts });
        return makeSession(sessionId, 'Second turn resumed');
      },
    };

    const sandboxRunner = createFakeSandboxRunner({ commitSha: 'deadbeef0001' });
    const harness = createDroidHarness({
      model: 'claude-sonnet-4-5',
      defaultAutonomy: 'low',
      maxAutonomyCeiling: 'medium',
      sessionFactory,
      sandboxRunner,
      emitOtelSpans: false,
    });

    // Turn 1: fresh session
    const drive1 = createTestDriveContext();
    drive1.pushPrompt('Implement feature A', { instructions: 'Follow AGENTS.md carefully.' });
    await harness.drive({ sessionId: 'vesper-sess-1', context: drive1.context });

    expect(createCalls).toHaveLength(1);
    expect(resumeCalls).toHaveLength(0);
    // Preserves AGENTS.md, .factory/skills, and custom droids via preset append
    expect(createCalls[0]?.disableBuiltinSkills).toBe(false);
    expect(createCalls[0]?.systemPrompt).toEqual({
      type: 'preset',
      preset: 'droid',
      append: 'Follow AGENTS.md carefully.',
    });
    expect(drive1.finishedTurns).toHaveLength(1);
    expect(drive1.finishedTurns[0]?.finishReason.unified).toBe('stop');
    expect(drive1.emittedParts.some((p) => p.type === 'text-delta' && p.delta === 'First turn done')).toBe(true);

    const savedState = drive1.storeMap.get('droid:session') as unknown as DroidDurableSessionState;
    expect(savedState.droidSessionId).toBe('droid-sess-001');
    expect(savedState.sandboxId).toBe('sbx-test-123');
    expect(savedState.commitSha).toBe('deadbeef0001');

    // Turn 2: durable resume using persisted store state
    const drive2 = createTestDriveContext(drive1.storeMap);
    drive2.pushPrompt('Now add tests for feature A');
    await harness.drive({ sessionId: 'vesper-sess-1', context: drive2.context });

    expect(createCalls).toHaveLength(1);
    expect(resumeCalls).toHaveLength(1);
    expect(resumeCalls[0]?.sessionId).toBe('droid-sess-001');
    expect(drive2.emittedParts.some((p) => p.type === 'text-delta' && p.delta === 'Second turn resumed')).toBe(true);
    expect(detachSpy).toHaveBeenCalledTimes(2);
  });

  it('rejects configuration or session requests that violate Factory project rules or autonomy ceiling', () => {
    expect(() =>
      createDroidHarness({
        defaultAutonomy: 'high',
        maxAutonomyCeiling: 'low',
      }),
    ).toThrow(AutonomyCeilingError);

    expect(() =>
      assertFactoryProjectRulesPreserved(
        {
          cwd: '/repo',
          autonomyLevel: 'low',
          disableBuiltinSkills: true,
        },
        true,
      ),
    ).toThrow(/disableBuiltinSkills/);

    expect(() =>
      assertFactoryProjectRulesPreserved(
        {
          cwd: '/repo',
          autonomyLevel: 'low',
          systemPrompt: 'Replace everything',
        },
        true,
      ),
    ).toThrow(/AGENTS\.md/);
  });

  it('aborts on wall-clock timeout and returns partial diff plus OTel trace ID', async () => {
    const exporter = new InMemorySpanExporter();
    const provider = new TracerProvider({
      spanProcessors: [new SimpleSpanProcessor({ exporter })],
    });
    const tracer = provider.getTracer('test-wallclock');

    const interruptSpy = vi.fn(async () => {});
    let currentTime = 1_000;

    const sessionFactory: DroidSessionFactory = {
      async createSession() {
        return {
          id: 'droid-timeout-1',
          async *stream(): AsyncIterable<DroidEventInput> {
            yield {
              type: 'assistant_text_delta',
              messageId: 'm1',
              blockIndex: 0,
              text: 'Working...',
            };
            // Advance fake clock past wallClockTimeoutMs before next frame.
            currentTime += 5_000;
            yield {
              type: 'assistant_text_delta',
              messageId: 'm1',
              blockIndex: 0,
              text: 'Should not continue',
            };
          },
          interrupt: interruptSpy,
          detach: vi.fn(async () => {}),
          close: vi.fn(async () => {}),
        };
      },
      async resumeSession() {
        throw new Error('Unexpected resume');
      },
    };

    const sandboxRunner = createFakeSandboxRunner({
      diff: 'diff --git a/src/app.ts b/src/app.ts\n+export const partial = true;\n',
    });

    const harness = createDroidHarness({
      wallClockTimeoutMs: 2_000,
      now: () => currentTime,
      tracer,
      emitOtelSpans: true,
      sessionFactory,
      sandboxRunner,
    });

    const drive = createTestDriveContext();
    drive.pushPrompt('Run a long migration');
    await harness.drive({ sessionId: 'sess-timeout', context: drive.context });

    expect(interruptSpy).toHaveBeenCalledTimes(1);
    expect(drive.finishedTurns).toHaveLength(1);
    const turn = drive.finishedTurns[0]!;
    expect(turn.finishReason).toEqual({
      unified: 'interrupted',
      raw: 'wall_clock_timeout',
    });

    const droidMeta = turn.harnessMetadata?.droid as Record<string, unknown>;
    const abortMeta = droidMeta.guardrailAbort as Record<string, unknown>;
    expect(abortMeta.reason).toBe('wall_clock_timeout');
    expect(abortMeta.partialDiff).toContain('export const partial = true;');
    expect(typeof abortMeta.traceId).toBe('string');
    expect((abortMeta.traceId as string).length).toBe(32);

    const turnSpan = exporter.getFinishedSpans().find((s) => s.name === 'vesper.droid.turn');
    expect(turnSpan?.spanContext().traceId).toBe(abortMeta.traceId);
    await provider.shutdown();
  });

  it('aborts on USD budget cap breach and returns partial diff plus trace ID', async () => {
    const exporter = new InMemorySpanExporter();
    const provider = new TracerProvider({
      spanProcessors: [new SimpleSpanProcessor({ exporter })],
    });
    const tracer = provider.getTracer('test-budget');

    const interruptSpy = vi.fn(async () => {});

    const sessionFactory: DroidSessionFactory = {
      async createSession() {
        return {
          id: 'droid-budget-1',
          async *stream(): AsyncIterable<DroidEventInput> {
            yield {
              type: 'token_usage_update',
              inputTokens: 500_000,
              outputTokens: 200_000,
              cacheCreationTokens: 0,
              cacheReadTokens: 0,
              thinkingTokens: 0,
            };
            yield {
              type: 'assistant_text_delta',
              messageId: 'm1',
              blockIndex: 0,
              text: 'Should be cut off',
            };
          },
          interrupt: interruptSpy,
          detach: vi.fn(async () => {}),
          close: vi.fn(async () => {}),
        };
      },
      async resumeSession() {
        throw new Error('Unexpected resume');
      },
    };

    const sandboxRunner = createFakeSandboxRunner({
      diff: 'diff --git a/src/budget.ts b/src/budget.ts\n+// partial work\n',
    });

    const harness = createDroidHarness({
      budgetCapUsd: 1.0,
      costPerInputTokenUsd: 3e-6,
      costPerOutputTokenUsd: 15e-6,
      tracer,
      emitOtelSpans: true,
      sessionFactory,
      sandboxRunner,
    });

    const drive = createTestDriveContext();
    drive.pushPrompt('Expensive refactor');
    await harness.drive({ sessionId: 'sess-budget', context: drive.context });

    expect(interruptSpy).toHaveBeenCalledTimes(1);
    const turn = drive.finishedTurns[0]!;
    expect(turn.finishReason).toEqual({
      unified: 'interrupted',
      raw: 'budget_cap_exceeded',
    });

    const droidMeta = turn.harnessMetadata?.droid as Record<string, unknown>;
    const abortMeta = droidMeta.guardrailAbort as Record<string, unknown>;
    expect(abortMeta.reason).toBe('budget_cap_exceeded');
    expect(abortMeta.partialDiff).toContain('// partial work');
    expect(abortMeta.estimatedCostUsd as number).toBeGreaterThan(1.0);
    expect(typeof abortMeta.traceId).toBe('string');
    expect((abortMeta.traceId as string).length).toBe(32);

    await provider.shutdown();
  });

  it('handles cancellation cleanly via stopAbortSignal', async () => {
    const detachSpy = vi.fn(async () => {});
    const sessionFactory: DroidSessionFactory = {
      async createSession() {
        return {
          id: 'droid-cancel-1',
          async *stream(_prompt, options): AsyncIterable<DroidEventInput> {
            yield {
              type: 'assistant_text_delta',
              messageId: 'm1',
              blockIndex: 0,
              text: 'Starting...',
            };
            if (options?.abortSignal?.aborted) {
              throw new Error('Aborted');
            }
          },
          interrupt: vi.fn(async () => {}),
          detach: detachSpy,
          close: vi.fn(async () => {}),
        };
      },
      async resumeSession() {
        throw new Error('Unexpected resume');
      },
    };

    const harness = createDroidHarness({
      emitOtelSpans: false,
      sessionFactory,
      sandboxRunner: createFakeSandboxRunner(),
    });

    const drive = createTestDriveContext();
    drive.pushPrompt('Cancel me');
    drive.stopController.abort();
    await harness.drive({ sessionId: 'sess-cancel', context: drive.context });

    expect(detachSpy).toHaveBeenCalledTimes(1);
    expect(drive.finishedTurns).toHaveLength(1);
  });
});
