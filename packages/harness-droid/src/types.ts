import type {
  HarnessV2,
  HarnessV2BuiltinToolSet,
  HarnessV2NetworkPolicy,
  HarnessV2RequestTransformation,
} from '@ai-sdk/harness';
import type {
  Experimental_SandboxRunOptions,
  Experimental_SandboxSession,
} from '@ai-sdk/provider-utils';

export type DroidSandboxRunResult = Awaited<
  ReturnType<Experimental_SandboxSession['run']>
>;
import type {
  ClientPermissionHandler,
  DroidStreamEvent,
  MessageOptions,
  TokenUsage,
  ToolUse,
} from '@factory/droid-sdk/node';
import type { Tracer } from '@opentelemetry/api';
import { z } from 'zod';

/**
 * Factory Droid autonomy levels ordered from least to most permissive.
 */
export const DROID_AUTONOMY_LEVELS = ['off', 'low', 'medium', 'high'] as const;

export type DroidAutonomyLevel = (typeof DROID_AUTONOMY_LEVELS)[number];

export const droidAutonomyLevelSchema = z.enum(DROID_AUTONOMY_LEVELS);

const AUTONOMY_RANK: Readonly<Record<DroidAutonomyLevel, number>> = {
  off: 0,
  low: 1,
  medium: 2,
  high: 3,
};

/**
 * Compares two Factory autonomy levels.
 */
export function compareAutonomyLevels(
  a: DroidAutonomyLevel,
  b: DroidAutonomyLevel,
): number {
  return AUTONOMY_RANK[a] - AUTONOMY_RANK[b];
}

/**
 * Explicit egress allowlist policy for Droid sandboxes.
 */
export interface DroidNetworkPolicy {
  /** Allowed outbound hostnames (e.g. `api.factory.ai`, `ai-gateway.vercel.sh`). */
  readonly allow: ReadonlyArray<string>;
  /** Optional allowed CIDR ranges. */
  readonly allowedCIDRs?: ReadonlyArray<string>;
  /** Optional denied CIDR ranges (takes precedence over allow lists). */
  readonly deniedCIDRs?: ReadonlyArray<string>;
}

export const droidNetworkPolicySchema = z.object({
  allow: z.array(z.string().min(1)).readonly(),
  allowedCIDRs: z.array(z.string().min(1)).readonly().optional(),
  deniedCIDRs: z.array(z.string().min(1)).readonly().optional(),
});

/**
 * Runtime-only credentials injected when opening a Droid sandbox session.
 * Never persisted into sandbox snapshots or bootstrap recipes.
 */
export interface DroidRuntimeCredentials {
  readonly vercelOidcToken?: string;
  readonly factoryApiKey?: string;
  readonly aiGatewayApiKey?: string;
  readonly aiGatewayBaseUrl?: string;
  readonly extraHeaders?: Readonly<Record<string, string>>;
}

/**
 * Supplemental raw JSON-RPC / stream event shapes accepted by the Droid event mapper
 * in addition to `@factory/droid-sdk`'s `DroidStreamEvent` union.
 */
export interface DroidThinkingEvent {
  readonly type: 'thinking';
  readonly text: string;
  readonly id?: string;
}

export interface DroidCompletionEvent {
  readonly type: 'completion';
  readonly sessionId?: string;
  readonly text?: string;
  readonly stopReason?: string;
  readonly tokenUsage?: TokenUsage | null;
  readonly durationMs?: number;
}

export type DroidEventInput =
  | DroidStreamEvent
  | ToolUse
  | DroidThinkingEvent
  | DroidCompletionEvent;

/**
 * Normalized options passed to `DroidSessionFactory.createSession`.
 */
export interface DroidCreateSessionRequest {
  readonly cwd: string;
  readonly sessionId?: string;
  readonly modelId?: string;
  readonly autonomyLevel: DroidAutonomyLevel;
  readonly systemPrompt?:
    | string
    | {
        readonly type: 'preset';
        readonly preset: 'droid';
        readonly append: string;
      };
  readonly permissionHandler?: ClientPermissionHandler;
  readonly restrictToolIds?: string[];
  readonly disableBuiltinSkills?: boolean;
  readonly abortSignal?: AbortSignal;
}

/**
 * Normalized options passed to `DroidSessionFactory.resumeSession`.
 */
export interface DroidResumeSessionRequest {
  readonly permissionHandler?: ClientPermissionHandler;
  readonly abortSignal?: AbortSignal;
}

/**
 * Structural subset of `@factory/droid-sdk`'s `DroidSession` used by the adapter.
 * Both real `DroidSession` instances and deterministic test doubles satisfy this interface.
 */
export interface DroidSessionLike {
  readonly id: string;
  readonly cwd?: string;
  stream(
    prompt: string,
    options?: MessageOptions & { includePartialMessages?: boolean },
  ): AsyncIterable<DroidEventInput>;
  interrupt(): Promise<void>;
  detach(): Promise<void>;
  close(): Promise<void>;
  compact?(params?: { customInstructions?: string }): Promise<unknown>;
}

/**
 * Injectable factory for creating and resuming Droid sessions.
 */
export interface DroidSessionFactory {
  createSession(options: DroidCreateSessionRequest): Promise<DroidSessionLike>;
  resumeSession(
    sessionId: string,
    options?: DroidResumeSessionRequest,
  ): Promise<DroidSessionLike>;
}

/**
 * Injectable sandbox runner surface for bootstrap verification, network policy
 * enforcement, runtime credential injection, and git diff capture.
 */
export interface DroidSandboxRunner {
  readonly id?: string;
  readonly defaultWorkingDirectory?: string;
  run(options: Experimental_SandboxRunOptions): PromiseLike<DroidSandboxRunResult>;
  writeTextFile?: Experimental_SandboxSession['writeTextFile'];
  readTextFile?: Experimental_SandboxSession['readTextFile'];
  setNetworkPolicy?: (policy: HarnessV2NetworkPolicy) => PromiseLike<void>;
  addRequestTransformations?: (
    transformations: ReadonlyArray<HarnessV2RequestTransformation>,
  ) => PromiseLike<void>;
}

/**
 * Durable session state persisted in `HarnessV2DriveContext.store`.
 */
export type DroidDurableSessionState = {
  readonly sessionId: string;
  readonly droidSessionId: string;
  readonly sandboxId: string | null;
  readonly commitSha: string | null;
  readonly autonomy: DroidAutonomyLevel;
  readonly model: string | null;
  readonly traceId: string | null;
};

/**
 * Metadata recorded when a guardrail (wall clock, budget cap, or cancellation)
 * aborts an in-flight turn.
 */
export type DroidGuardrailAbortMetadata = {
  readonly reason: 'wall_clock_timeout' | 'budget_cap_exceeded' | 'cancelled';
  readonly traceId: string;
  readonly partialDiff: string | null;
  readonly estimatedCostUsd: number | null;
  readonly elapsedMs: number;
};

/**
 * Default pinned Factory Droid CLI version and checksum.
 */
export const DEFAULT_DROID_VERSION = '1.28.0';
export const DEFAULT_DROID_SHA256 =
  '339ecc5ba648ef6001f1e1c06c329d217e43012450bf1f12291aa5c0dfab7174';
export const DEFAULT_DROID_DOWNLOAD_BASE_URL =
  'https://downloads.factory.ai/factory-cli/releases';

/**
 * Default egress allowlist covering Factory control plane and Vercel AI Gateway.
 */
export const DEFAULT_DROID_NETWORK_ALLOWLIST: ReadonlyArray<string> = [
  'api.factory.ai',
  'downloads.factory.ai',
  'ai-gateway.vercel.sh',
];

/**
 * Configuration for `@vesper/harness-droid`.
 */
export interface DroidHarnessConfig {
  /** Pinned Factory Droid CLI release version (e.g. `1.28.0`). */
  readonly droidVersion?: string;
  /** Expected SHA-256 hex digest of the pinned `droid` binary/archive. */
  readonly droidSha256?: string;
  /** Base URL for downloading pinned Droid binaries. */
  readonly downloadBaseUrl?: string;
  /** Default autonomy level for new sessions. Must not exceed `maxAutonomyCeiling`. */
  readonly defaultAutonomy?: DroidAutonomyLevel;
  /** Repository safety ceiling that Droid autonomy may never silently exceed. */
  readonly maxAutonomyCeiling?: DroidAutonomyLevel;
  /** Optional default model identifier. */
  readonly model?: string;
  /** Emit OpenTelemetry child spans for Vercel Agent Runs. Defaults to `true`. */
  readonly emitOtelSpans?: boolean;
  /** Optional custom OTel tracer (useful for deterministic testing). */
  readonly tracer?: Tracer;
  /** Explicit sandbox egress allowlist. */
  readonly networkPolicy?: DroidNetworkPolicy;
  /** Optional per-turn USD budget cap. */
  readonly budgetCapUsd?: number;
  /** Cost per input token in USD used for budget estimation. */
  readonly costPerInputTokenUsd?: number;
  /** Cost per output token in USD used for budget estimation. */
  readonly costPerOutputTokenUsd?: number;
  /** Optional per-turn wall-clock timeout in milliseconds. */
  readonly wallClockTimeoutMs?: number;
  /**
   * Preserve Factory project rules (`AGENTS.md`, `.factory/skills`, custom droids).
   * Defaults to `true`.
   */
  readonly preserveFactoryProjectRules?: boolean;
  /** Runtime credentials injected at session open (never baked into snapshots). */
  readonly runtimeCredentials?: DroidRuntimeCredentials;
  /** Injectable session factory for deterministic unit and contract testing. */
  readonly sessionFactory?: DroidSessionFactory;
  /** Injectable sandbox runner for deterministic bootstrap and diff tests. */
  readonly sandboxRunner?: DroidSandboxRunner;
  /** Injectable clock for deterministic timeout testing. */
  readonly now?: () => number;
}

export const droidHarnessStaticConfigSchema = z.object({
  droidVersion: z
    .string()
    .regex(/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/, 'droidVersion must be a pinned semver')
    .default(DEFAULT_DROID_VERSION),
  droidSha256: z
    .string()
    .regex(/^[a-fA-F0-9]{64}$/, 'droidSha256 must be a 64-character SHA-256 hex digest')
    .default(DEFAULT_DROID_SHA256),
  downloadBaseUrl: z.string().url().default(DEFAULT_DROID_DOWNLOAD_BASE_URL),
  defaultAutonomy: droidAutonomyLevelSchema.default('low'),
  maxAutonomyCeiling: droidAutonomyLevelSchema.default('medium'),
  model: z.string().min(1).optional(),
  emitOtelSpans: z.boolean().default(true),
  networkPolicy: droidNetworkPolicySchema.optional(),
  budgetCapUsd: z.number().positive().optional(),
  costPerInputTokenUsd: z.number().nonnegative().default(3e-6),
  costPerOutputTokenUsd: z.number().nonnegative().default(15e-6),
  wallClockTimeoutMs: z.number().int().positive().optional(),
  preserveFactoryProjectRules: z.boolean().default(true),
});

export type ResolvedDroidHarnessStaticConfig = z.infer<
  typeof droidHarnessStaticConfigSchema
>;

export type DroidHarness<
  TBuiltinTools extends HarnessV2BuiltinToolSet = HarnessV2BuiltinToolSet,
> = HarnessV2<TBuiltinTools> & {
  readonly config: ResolvedDroidHarnessStaticConfig;
};
