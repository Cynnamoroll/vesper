import {
  createEmptyHarnessV2Usage,
  HARNESS_V2_QUESTIONS_TOOL_NAME,
  HarnessCancellationError,
  harnessV2BuiltinTool,
  type HarnessV2Authentication,
  type HarnessV2BuiltinToolSet,
  type HarnessV2Capabilities,
  type HarnessV2DriveContext,
  type HarnessV2FinishReason,
  type HarnessV2LogSubmissionEvent,
  type HarnessV2TurnSettings,
  type HarnessV2Usage,
} from '@ai-sdk/harness';
import type { JSONObject } from '@ai-sdk/provider';
import {
  AutonomyLevel,
  createSession as sdkCreateSession,
  resumeSession as sdkResumeSession,
} from '@factory/droid-sdk/node';
import { z } from 'zod';
import {
  ApprovalPauseError,
  assertFactoryProjectRulesPreserved,
  DroidApprovalBridge,
  enforceAutonomyCeiling,
} from './approval-bridge.js';
import { createDroidEventMapper } from './event-mapper.js';
import {
  buildDroidBootstrapRecipe,
  buildRuntimeDroidEnv,
  buildRuntimeRequestTransformations,
  toHarnessNetworkPolicy,
} from './sandbox-bootstrap.js';
import {
  droidHarnessStaticConfigSchema,
  type DroidAutonomyLevel,
  type DroidCreateSessionRequest,
  type DroidDurableSessionState,
  type DroidGuardrailAbortMetadata,
  type DroidHarness,
  type DroidHarnessConfig,
  type DroidResumeSessionRequest,
  type DroidSandboxRunner,
  type DroidSessionFactory,
  type DroidSessionLike,
} from './types.js';

const HARNESS_ID = 'droid';
const SESSION_STORE_KEY = 'droid:session';

/**
 * Built-in Factory Droid tools declared in `@ai-sdk/harness` `HarnessV2` format
 * with canonical tool metadata for cross-harness policy evaluation.
 */
export const DROID_BUILTIN_TOOLS = {
  Read: harnessV2BuiltinTool({
    description: 'Read a file from the workspace.',
    inputSchema: z.object({
      file_path: z.string(),
      offset: z.number().optional(),
      limit: z.number().optional(),
    }),
    canonicalTool: {
      kind: 'readFile',
      getFilePath: (input) => input.file_path,
    },
  }),
  Create: harnessV2BuiltinTool({
    description: 'Create or overwrite a file in the workspace.',
    inputSchema: z.object({
      file_path: z.string(),
      content: z.string(),
    }),
    canonicalTool: {
      kind: 'writeFile',
      getFilePath: (input) => input.file_path,
    },
  }),
  Edit: harnessV2BuiltinTool({
    description: 'Apply a targeted edit to an existing file.',
    inputSchema: z.object({
      file_path: z.string(),
      old_str: z.string(),
      new_str: z.string(),
    }),
    canonicalTool: {
      kind: 'editFile',
      getFilePath: (input) => input.file_path,
    },
  }),
  ApplyPatch: harnessV2BuiltinTool({
    description: 'Apply a multi-file patch to the workspace.',
    inputSchema: z.object({
      patch: z.string(),
      file_paths: z.array(z.string()).optional(),
    }),
    canonicalTool: {
      kind: 'patchFiles',
      getFilePaths: (input) => input.file_paths,
    },
  }),
  Execute: harnessV2BuiltinTool({
    description: 'Execute a shell command in the workspace.',
    inputSchema: z.object({
      command: z.string(),
      cwd: z.string().optional(),
    }),
    canonicalTool: {
      kind: 'shell',
      getCommand: (input) => input.command,
      getCwd: (input) => input.cwd,
    },
  }),
  Grep: harnessV2BuiltinTool({
    description: 'Search workspace file contents by pattern.',
    inputSchema: z.object({
      pattern: z.string(),
      path: z.string().optional(),
    }),
    canonicalTool: {
      kind: 'grep',
      getPattern: (input) => input.pattern,
    },
  }),
  Glob: harnessV2BuiltinTool({
    description: 'Find workspace files matching a glob pattern.',
    inputSchema: z.object({
      pattern: z.string(),
    }),
    canonicalTool: {
      kind: 'glob',
      getPattern: (input) => input.pattern,
    },
  }),
  WebSearch: harnessV2BuiltinTool({
    description: 'Search the web for documentation or facts.',
    inputSchema: z.object({
      query: z.string(),
    }),
    canonicalTool: {
      kind: 'webSearch',
      getQuery: (input) => input.query,
    },
  }),
  FetchUrl: harnessV2BuiltinTool({
    description: 'Fetch content from a URL.',
    inputSchema: z.object({
      url: z.string(),
    }),
    canonicalTool: {
      kind: 'webFetch',
      getUrl: (input) => input.url,
    },
  }),
  [HARNESS_V2_QUESTIONS_TOOL_NAME]: harnessV2BuiltinTool({
    description: 'Ask the user one or more structured questions and await their answers.',
    inputSchema: z.object({
      allowPartialAnswers: z.boolean(),
      questions: z.array(
        z.object({
          id: z.string().min(1),
          question: z.string().min(1),
          header: z.string().optional(),
          options: z
            .array(
              z.object({
                id: z.string().min(1),
                label: z.string().min(1),
                description: z.string().optional(),
                preview: z.string().optional(),
              }),
            )
            .optional(),
          allowMultiple: z.boolean().optional(),
          allowFreeForm: z.union([z.boolean(), z.object({ secret: z.boolean() })]).optional(),
        }),
      ),
    }),
    outputSchema: z.discriminatedUnion('action', [
      z.object({
        action: z.literal('answered'),
        answers: z.record(
          z.string(),
          z.object({
            optionIds: z.array(z.string()),
            freeform: z.string().optional(),
          }),
        ),
      }),
      z.object({
        action: z.literal('partially-answered'),
        answers: z.record(
          z.string(),
          z.object({
            optionIds: z.array(z.string()),
            freeform: z.string().optional(),
          }),
        ),
      }),
      z.object({ action: z.literal('declined') }),
      z.object({ action: z.literal('cancelled') }),
    ]),
  }),
} as const satisfies HarnessV2BuiltinToolSet;

export type DroidBuiltinTools = typeof DROID_BUILTIN_TOOLS;

const DROID_CAPABILITIES: HarnessV2Capabilities = {
  vision: true,
  steering: false,
  structuredOutput: true,
  manualCompaction: true,
  browserRuntime: false,
  builtinToolFiltering: true,
  providerOptions: false,
};

const DROID_AUTHENTICATION: HarnessV2Authentication = {
  direct: {
    defaultProvider: 'factory',
    providers: {
      factory: {
        apiKeyEnvVars: ['FACTORY_API_KEY'],
        extraEnvVars: ['FACTORY_API_URL'],
      },
    },
  },
};

function toSdkAutonomyLevel(level: DroidAutonomyLevel): AutonomyLevel {
  switch (level) {
    case 'off':
      return AutonomyLevel.Off;
    case 'low':
      return AutonomyLevel.Low;
    case 'medium':
      return AutonomyLevel.Medium;
    case 'high':
      return AutonomyLevel.High;
  }
}

/**
 * Default session factory wrapping `@factory/droid-sdk/node`'s `createSession`
 * and `resumeSession`.
 */
export function createNodeDroidSessionFactory(): DroidSessionFactory {
  return {
    async createSession(request: DroidCreateSessionRequest): Promise<DroidSessionLike> {
      const session = await sdkCreateSession({
        cwd: request.cwd,
        sessionId: request.sessionId,
        modelId: request.modelId,
        autonomyLevel: toSdkAutonomyLevel(request.autonomyLevel),
        systemPrompt:
          typeof request.systemPrompt === 'object'
            ? {
                type: 'preset',
                preset: 'droid',
                append: request.systemPrompt.append,
              }
            : request.systemPrompt,
        permissionHandler: request.permissionHandler,
        restrictToolIds: request.restrictToolIds,
        disableBuiltinSkills: request.disableBuiltinSkills,
        abortSignal: request.abortSignal,
      });
      return session;
    },
    async resumeSession(
      sessionId: string,
      request?: DroidResumeSessionRequest,
    ): Promise<DroidSessionLike> {
      const session = await sdkResumeSession(sessionId, {
        permissionHandler: request?.permissionHandler,
        abortSignal: request?.abortSignal,
      });
      return session;
    },
  };
}

/**
 * Creates a `@ai-sdk/harness` `HarnessV2` adapter backed by Factory Droid.
 */
export function createDroidHarness(
  config: DroidHarnessConfig = {},
): DroidHarness<DroidBuiltinTools> {
  const staticConfig = droidHarnessStaticConfigSchema.parse({
    droidVersion: config.droidVersion,
    droidSha256: config.droidSha256,
    downloadBaseUrl: config.downloadBaseUrl,
    defaultAutonomy: config.defaultAutonomy,
    maxAutonomyCeiling: config.maxAutonomyCeiling,
    model: config.model,
    emitOtelSpans: config.emitOtelSpans,
    networkPolicy: config.networkPolicy,
    budgetCapUsd: config.budgetCapUsd,
    costPerInputTokenUsd: config.costPerInputTokenUsd,
    costPerOutputTokenUsd: config.costPerOutputTokenUsd,
    wallClockTimeoutMs: config.wallClockTimeoutMs,
    preserveFactoryProjectRules: config.preserveFactoryProjectRules,
  });

  // Fail fast if defaultAutonomy exceeds maxAutonomyCeiling.
  enforceAutonomyCeiling(
    staticConfig.defaultAutonomy,
    staticConfig.maxAutonomyCeiling,
  );

  const bootstrap = buildDroidBootstrapRecipe({
    droidVersion: staticConfig.droidVersion,
    droidSha256: staticConfig.droidSha256,
    downloadBaseUrl: staticConfig.downloadBaseUrl,
  });

  const sessionFactory = config.sessionFactory ?? createNodeDroidSessionFactory();
  const now = config.now ?? (() => Date.now());

  return {
    specificationVersion: 'harness-v2',
    harnessId: HARNESS_ID,
    builtinTools: DROID_BUILTIN_TOOLS,
    capabilities: DROID_CAPABILITIES,
    authentication: DROID_AUTHENTICATION,
    bootstrap,
    config: staticConfig,

    async drive({ sessionId, context }): Promise<void> {
      const pendingTurn = selectPendingPromptTurn(context);
      if (!pendingTurn) {
        return;
      }

      const { promptText, settings, deliveredSubmissionIds, turnIndex } = pendingTurn;
      const requestedAutonomy = resolveRequestedAutonomy(
        settings,
        staticConfig.defaultAutonomy,
      );
      const effectiveAutonomy = enforceAutonomyCeiling(
        requestedAutonomy,
        staticConfig.maxAutonomyCeiling,
      );
      const resolvedModel = settings.model ?? staticConfig.model;

      // Resolve sandbox runner (either injected or from HarnessV2DriveContext) and apply network policy.
      const { runner, workDir, sandboxId } = await resolveSandboxForDrive(
        context,
        config.sandboxRunner,
      );

      if (runner?.setNetworkPolicy && staticConfig.networkPolicy) {
        await runner.setNetworkPolicy(toHarnessNetworkPolicy(staticConfig.networkPolicy));
      }

      // Inject runtime credentials via out-of-sandbox request transformations when available.
      if (config.runtimeCredentials && runner?.addRequestTransformations) {
        const transformations = buildRuntimeRequestTransformations(
          config.runtimeCredentials,
        );
        if (transformations.length > 0) {
          await runner.addRequestTransformations(transformations);
        }
      }
      // Keep runtime env helper ready for callers inspecting brokered env configuration.
      void buildRuntimeDroidEnv(config.runtimeCredentials, {
        useRequestTransformations: Boolean(runner?.addRequestTransformations),
      });

      const mapper = createDroidEventMapper({
        sessionId,
        model: resolvedModel,
        autonomy: effectiveAutonomy,
        emitOtelSpans: staticConfig.emitOtelSpans,
        tracer: config.tracer,
      });

      const approvalBridge = new DroidApprovalBridge({
        maxAutonomyCeiling: staticConfig.maxAutonomyCeiling,
        store: context.store,
        mode: 'suspend',
      });

      const turnAbortController = new AbortController();
      const abortListeners: Array<() => void> = [];
      const linkSignal = (sig: AbortSignal) => {
        const onAbort = () => turnAbortController.abort(sig.reason);
        if (sig.aborted) {
          onAbort();
        } else {
          sig.addEventListener('abort', onAbort, { once: true });
          abortListeners.push(() => sig.removeEventListener('abort', onAbort));
        }
      };
      linkSignal(context.stopAbortSignal);
      linkSignal(context.yieldAbortSignal);

      // Watch for cancel submissions appended to the log mid-turn.
      const unsubscribeLog = context.log.onAppend(() => {
        const hasCancel = context.log
          .getUndeliveredSubmissions()
          .some((s) => s.data.type === 'cancel');
        if (hasCancel) {
          turnAbortController.abort(new HarnessCancellationError({ message: 'Turn cancelled' }));
        }
      });

      let guardrailAbort: DroidGuardrailAbortMetadata | undefined;
      let timerHandle: ReturnType<typeof setTimeout> | undefined;
      let droidSession: DroidSessionLike | undefined;
      const startedAt = now();

      try {
        const permissionHandler = approvalBridge.createPermissionHandler({
          gateBuiltinTool: context.gateBuiltinTool,
          onOutcome: (toolCallId, outcome) => {
            mapper.recordApprovalOutcome(toolCallId, String(outcome));
          },
          abortSignal: turnAbortController.signal,
        });

        // Resume existing durable Droid session if stored; otherwise create fresh session.
        const existingState = context.store.get<DroidDurableSessionState>({
          key: SESSION_STORE_KEY,
        });

        if (existingState?.droidSessionId) {
          droidSession = await sessionFactory.resumeSession(
            existingState.droidSessionId,
            {
              permissionHandler,
              abortSignal: turnAbortController.signal,
            },
          );
        } else {
          const createRequest: DroidCreateSessionRequest = {
            cwd: workDir,
            sessionId,
            modelId: resolvedModel,
            autonomyLevel: effectiveAutonomy,
            // Preserve AGENTS.md, .factory/skills, and custom droids by appending to the droid preset.
            systemPrompt: settings.instructions
              ? {
                  type: 'preset',
                  preset: 'droid',
                  append: settings.instructions,
                }
              : undefined,
            permissionHandler,
            restrictToolIds: settings.activeBuiltinToolNames
              ? [...settings.activeBuiltinToolNames]
              : undefined,
            disableBuiltinSkills: false,
            abortSignal: turnAbortController.signal,
          };

          assertFactoryProjectRulesPreserved(
            createRequest,
            staticConfig.preserveFactoryProjectRules,
          );

          droidSession = await sessionFactory.createSession(createRequest);
        }

        const commitSha = await captureCommitSha(runner, turnAbortController.signal);
        const durableState: DroidDurableSessionState = {
          sessionId,
          droidSessionId: droidSession.id,
          sandboxId: sandboxId ?? existingState?.sandboxId ?? null,
          commitSha: commitSha ?? existingState?.commitSha ?? null,
          autonomy: effectiveAutonomy,
          model: resolvedModel ?? null,
          traceId: mapper.getTraceId(),
        };

        await context.store.set({
          key: SESSION_STORE_KEY,
          value: durableState,
        });

        await context.log.append({
          type: 'harness:droid.session',
          data: durableState,
        });

        // Set up wall-clock timeout guardrail if configured.
        if (staticConfig.wallClockTimeoutMs !== undefined) {
          timerHandle = setTimeout(() => {
            if (!guardrailAbort) {
              guardrailAbort = {
                reason: 'wall_clock_timeout',
                traceId: mapper.getTraceId(),
                partialDiff: null,
                estimatedCostUsd: null,
                elapsedMs: Math.max(0, now() - startedAt),
              };
            }
            turnAbortController.abort(new Error('Wall-clock timeout exceeded'));
            void droidSession?.interrupt();
          }, staticConfig.wallClockTimeoutMs);
        }

        let finishReason: HarnessV2FinishReason = { unified: 'stop', raw: 'completed' };
        let terminalError: { readonly message: string } | undefined;
        let approvalSuspended = false;

        const effectResult = await context.effect({
          key: `droid:turn:${turnIndex}`,
          name: 'droid.turn',
          replay: 'never',
          input: {
            prompt: promptText,
            droidSessionId: droidSession.id,
            autonomy: effectiveAutonomy,
            model: resolvedModel ?? null,
          },
          deliveredSubmissionIds,
          fn: async (effectContext) => {
            linkSignal(effectContext.abortSignal);

            const stream = droidSession!.stream(promptText, {
              includePartialMessages: true,
              abortSignal: turnAbortController.signal,
            });

            try {
              for await (const event of stream) {
                if (turnAbortController.signal.aborted) {
                  break;
                }

                // Check elapsed wall-clock synchronously in case a fake clock jumped.
                if (
                  staticConfig.wallClockTimeoutMs !== undefined &&
                  now() - startedAt >= staticConfig.wallClockTimeoutMs
                ) {
                  guardrailAbort = {
                    reason: 'wall_clock_timeout',
                    traceId: mapper.getTraceId(),
                    partialDiff: await capturePartialDiff(runner),
                    estimatedCostUsd: estimateCostUsd(
                      mapper.getUsage(),
                      staticConfig.costPerInputTokenUsd,
                      staticConfig.costPerOutputTokenUsd,
                    ),
                    elapsedMs: Math.max(0, now() - startedAt),
                  };
                  await droidSession!.interrupt();
                  finishReason = { unified: 'interrupted', raw: 'wall_clock_timeout' };
                  break;
                }

                const mapped = mapper.mapEvent(event);
                for (const part of mapped.parts) {
                  effectContext.emit(part);
                }

                if (mapped.finishReason) {
                  finishReason = mapped.finishReason;
                }
                if (mapped.error) {
                  terminalError = mapped.error;
                }

                // Enforce USD budget cap if configured.
                if (staticConfig.budgetCapUsd !== undefined) {
                  const estimatedCost = estimateCostUsd(
                    mapper.getUsage(),
                    staticConfig.costPerInputTokenUsd,
                    staticConfig.costPerOutputTokenUsd,
                  );
                  if (estimatedCost > staticConfig.budgetCapUsd) {
                    guardrailAbort = {
                      reason: 'budget_cap_exceeded',
                      traceId: mapper.getTraceId(),
                      partialDiff: await capturePartialDiff(runner),
                      estimatedCostUsd: estimatedCost,
                      elapsedMs: Math.max(0, now() - startedAt),
                    };
                    await droidSession!.interrupt();
                    finishReason = {
                      unified: 'interrupted',
                      raw: 'budget_cap_exceeded',
                    };
                    break;
                  }
                }
              }
            } catch (error) {
              if (error instanceof ApprovalPauseError) {
                approvalSuspended = true;
                return {
                  suspended: true,
                  correlationId: error.correlationId,
                  toolCallId: error.toolCallId,
                  toolName: error.toolName,
                };
              }
              if (guardrailAbort) {
                guardrailAbort = {
                  ...guardrailAbort,
                  partialDiff:
                    guardrailAbort.partialDiff ?? (await capturePartialDiff(runner)),
                  estimatedCostUsd:
                    guardrailAbort.estimatedCostUsd ??
                    estimateCostUsd(
                      mapper.getUsage(),
                      staticConfig.costPerInputTokenUsd,
                      staticConfig.costPerOutputTokenUsd,
                    ),
                };
                finishReason = {
                  unified: 'interrupted',
                  raw: guardrailAbort.reason,
                };
              } else if (
                error instanceof HarnessCancellationError ||
                turnAbortController.signal.aborted
              ) {
                const isCancel =
                  error instanceof HarnessCancellationError ||
                  turnAbortController.signal.reason instanceof HarnessCancellationError;
                if (isCancel) {
                  finishReason = { unified: 'cancelled', raw: 'cancelled' };
                  throw new HarnessCancellationError({
                    message: 'Droid turn cancelled',
                    cause: error,
                  });
                }
                finishReason = { unified: 'interrupted', raw: 'aborted' };
              } else {
                const message = error instanceof Error ? error.message : String(error);
                terminalError = { message };
                finishReason = { unified: 'error', raw: 'exception' };
              }
            }

            if (guardrailAbort && guardrailAbort.partialDiff === null) {
              guardrailAbort = {
                ...guardrailAbort,
                partialDiff: await capturePartialDiff(runner),
              };
            }

            return {
              droidSessionId: droidSession!.id,
              traceId: mapper.getTraceId(),
              finishReason: finishReason.unified,
              ...(guardrailAbort ? { guardrailAbort } : {}),
            };
          },
        });

        const totalUsage = mapper.getUsage();
        const postCommitSha = await captureCommitSha(runner);
        const turnMetadata: JSONObject = {
          sessionId,
          droidSessionId: droidSession.id,
          sandboxId: durableState.sandboxId,
          commitSha: postCommitSha ?? durableState.commitSha,
          autonomy: effectiveAutonomy,
          traceId: mapper.getTraceId(),
          ...(guardrailAbort ? { guardrailAbort } : {}),
        };

        if (postCommitSha && postCommitSha !== durableState.commitSha) {
          await context.store.set({
            key: SESSION_STORE_KEY,
            value: { ...durableState, commitSha: postCommitSha },
          });
        }

        await context.finishStep({
          stepNumber: 0,
          finishReason,
          usage: totalUsage,
          harnessMetadata: { [HARNESS_ID]: turnMetadata },
        });

        // When suspended on human approval, return without finishing the turn so
        // a later drive can resume cleanly with the human's decision.
        if (approvalSuspended) {
          return;
        }

        if (effectResult.type === 'error') {
          finishReason = { unified: 'error', raw: 'effect_error' };
          terminalError = effectResult.error;
        } else if (effectResult.type === 'interrupted' && !guardrailAbort) {
          finishReason = { unified: 'cancelled', raw: 'cancelled' };
        }

        await context.finishTurn({
          finishReason,
          totalUsage,
          harnessMetadata: { [HARNESS_ID]: turnMetadata },
          ...(terminalError ? { error: terminalError } : {}),
        });
      } finally {
        if (timerHandle !== undefined) {
          clearTimeout(timerHandle);
        }
        unsubscribeLog();
        for (const remove of abortListeners) {
          remove();
        }
        mapper.finish(
          guardrailAbort
            ? {
                error: new Error(`Droid turn aborted: ${guardrailAbort.reason}`),
                statusMessage: guardrailAbort.reason,
              }
            : undefined,
        );
        if (droidSession) {
          await droidSession.detach();
        }
      }
    },
  };
}

/**
 * Default Factory Droid `HarnessV2` instance.
 */
export const droid = createDroidHarness();

export default droid;

function selectPendingPromptTurn(context: HarnessV2DriveContext): {
  readonly promptText: string;
  readonly settings: HarnessV2TurnSettings;
  readonly deliveredSubmissionIds: readonly string[];
  readonly turnIndex: number;
} | undefined {
  const undelivered = context.log.getUndeliveredSubmissions();
  const promptSubmissions = undelivered.filter(
    (
      submission,
    ): submission is HarnessV2LogSubmissionEvent & {
      readonly data: Extract<HarnessV2LogSubmissionEvent['data'], { readonly type: 'prompt' }>;
    } => submission.data.type === 'prompt',
  );

  if (promptSubmissions.length === 0) {
    return undefined;
  }

  const promptText = promptSubmissions
    .map((s) => extractUserMessageText(s.data.message.content))
    .join('\n\n');

  const latestPrompt = promptSubmissions[promptSubmissions.length - 1]!;
  return {
    promptText,
    settings: latestPrompt.data.settings,
    deliveredSubmissionIds: promptSubmissions.map((s) => s.id),
    turnIndex: context.log.getTurns().length,
  };
}

function extractUserMessageText(
  content: Extract<HarnessV2LogSubmissionEvent['data'], { readonly type: 'prompt' }>['message']['content'],
): string {
  if (typeof content === 'string') {
    return content;
  }
  return content
    .map((part) => (part.type === 'text' ? part.text : `[file:${part.filename ?? part.mediaType}]`))
    .join('\n');
}

function resolveRequestedAutonomy(
  settings: HarnessV2TurnSettings,
  fallback: DroidAutonomyLevel,
): DroidAutonomyLevel {
  const droidOpts = settings.providerOptions?.[HARNESS_ID];
  if (droidOpts && typeof droidOpts.autonomy === 'string') {
    const candidate = droidOpts.autonomy;
    if (
      candidate === 'off' ||
      candidate === 'low' ||
      candidate === 'medium' ||
      candidate === 'high'
    ) {
      return candidate;
    }
  }
  return fallback;
}

async function resolveSandboxForDrive(
  context: HarnessV2DriveContext,
  injectedRunner?: DroidSandboxRunner,
): Promise<{
  readonly runner?: DroidSandboxRunner;
  readonly workDir: string;
  readonly sandboxId?: string;
}> {
  if (injectedRunner) {
    return {
      runner: injectedRunner,
      workDir: injectedRunner.defaultWorkingDirectory ?? process.cwd(),
      sandboxId: injectedRunner.id,
    };
  }

  try {
    const resolved = await context.sandbox();
    const session = resolved.session;
    const maybeId = 'id' in session && typeof session.id === 'string' ? session.id : undefined;
    return {
      runner: session,
      workDir: resolved.workDir,
      sandboxId: maybeId,
    };
  } catch {
    return {
      runner: undefined,
      workDir: process.cwd(),
      sandboxId: undefined,
    };
  }
}

async function captureCommitSha(
  runner: DroidSandboxRunner | undefined,
  abortSignal?: AbortSignal,
): Promise<string | undefined> {
  if (!runner) {
    return undefined;
  }
  try {
    const res = await runner.run({
      command: 'git rev-parse HEAD',
      abortSignal,
    });
    if (res.exitCode === 0) {
      const sha = res.stdout.trim();
      return sha.length > 0 ? sha : undefined;
    }
  } catch {
    // Non-git workspace or unavailable runner.
  }
  return undefined;
}

async function capturePartialDiff(
  runner: DroidSandboxRunner | undefined,
): Promise<string | null> {
  if (!runner) {
    return null;
  }
  try {
    const res = await runner.run({ command: 'git diff HEAD' });
    if (res.exitCode === 0) {
      return res.stdout;
    }
  } catch {
    // Ignore diff capture failure on shutdown.
  }
  return null;
}

function estimateCostUsd(
  usage: HarnessV2Usage,
  costPerInputTokenUsd: number,
  costPerOutputTokenUsd: number,
): number {
  const inputTotal = usage.inputTokens.total ?? 0;
  const outputTotal = usage.outputTokens.total ?? 0;
  return inputTotal * costPerInputTokenUsd + outputTotal * costPerOutputTokenUsd;
}

export { createEmptyHarnessV2Usage };
