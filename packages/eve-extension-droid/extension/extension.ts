import { defineExtension } from 'eve/extension';
import {
  compareAutonomyLevels,
  DEFAULT_DROID_NETWORK_ALLOWLIST,
  DEFAULT_DROID_SHA256,
  DEFAULT_DROID_VERSION,
  droidAutonomyLevelSchema,
} from '@vesper/harness-droid/types';
import { z } from 'zod';

const PINNED_SEMVER_RE = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/;
const SHA256_HEX_RE = /^[a-fA-F0-9]{64}$/;

export const droidExtensionApprovalPolicySchema = z.enum(['auto', 'always', 'once']);

export type DroidExtensionApprovalPolicy = z.infer<
  typeof droidExtensionApprovalPolicySchema
>;

export const droidExtensionConfigSchema = z
  .object({
    /** Pinned Factory Droid CLI release version (e.g. `1.28.0`). */
    droidVersion: z
      .string()
      .regex(PINNED_SEMVER_RE, 'droidVersion must be a pinned semver')
      .default(DEFAULT_DROID_VERSION),
    /** Expected 64-character SHA-256 hex digest for the pinned Droid binary. */
    droidSha256: z
      .string()
      .regex(SHA256_HEX_RE, 'droidSha256 must be a 64-character SHA-256 hex digest')
      .default(DEFAULT_DROID_SHA256),
    /** Default autonomy level for new Droid sessions. Must not exceed `maxAutonomyCeiling`. */
    defaultAutonomy: droidAutonomyLevelSchema.default('low'),
    /** Repository safety ceiling that Droid sessions may never silently exceed. */
    maxAutonomyCeiling: droidAutonomyLevelSchema.default('medium'),
    /** Optional Vercel AI Gateway model identifier (e.g. `anthropic/claude-sonnet-4.6`). */
    model: z.string().min(1).optional(),
    /** Emit OpenTelemetry child spans for Vercel Agent Runs. */
    emitOtelSpans: z.boolean().default(true),
    /** Per-run wall-clock timeout guardrail in milliseconds. */
    wallClockTimeoutMs: z.number().int().positive().default(15 * 60 * 1000),
    /** Optional per-run USD budget cap guardrail. */
    budgetCapUsd: z.number().positive().optional(),
    /** Explicit sandbox egress host allowlist. Wildcards are forbidden. */
    networkPolicyAllow: z
      .array(z.string().min(1))
      .default([...DEFAULT_DROID_NETWORK_ALLOWLIST]),
    /** Approval policy applied to `droid_run` workflow invocations. */
    approvalPolicy: droidExtensionApprovalPolicySchema.default('auto'),
  })
  .superRefine((value, ctx) => {
    if (compareAutonomyLevels(value.defaultAutonomy, value.maxAutonomyCeiling) > 0) {
      ctx.addIssue({
        code: 'custom',
        path: ['defaultAutonomy'],
        message: `defaultAutonomy "${value.defaultAutonomy}" cannot exceed maxAutonomyCeiling "${value.maxAutonomyCeiling}".`,
      });
    }

    for (let i = 0; i < value.networkPolicyAllow.length; i += 1) {
      const host = value.networkPolicyAllow[i]?.trim() ?? '';
      if (host === '*' || host.includes('*') || host.length === 0) {
        ctx.addIssue({
          code: 'custom',
          path: ['networkPolicyAllow', i],
          message: `Wildcard or empty host "${host}" is forbidden in networkPolicyAllow.`,
        });
      }
    }
  });

export type DroidExtensionConfigInput = z.input<typeof droidExtensionConfigSchema>;
export type DroidExtensionConfig = z.output<typeof droidExtensionConfigSchema>;

export const droidExtension = defineExtension({
  config: droidExtensionConfigSchema,
});

export default droidExtension;
