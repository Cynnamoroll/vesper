import {
  QueueClient,
  type MessageHandler,
  type MessageMetadata,
  type QueueConsumer,
  type QueueProducer,
  type RetryDirective,
  type RetryHandler,
  type SendOptions,
  type SendResult,
  type VercelRegion,
} from '@vercel/queue';
import { droidAutonomyLevelSchema } from '@vesper/harness-droid/types';
import { z } from 'zod';
import { computeWorkflowStepKey } from './checkpoint-store.js';

export const DEFAULT_DROID_DISPATCH_TOPIC = 'vesper-droid-dispatch';
export const DEFAULT_DROID_QUEUE_REGION: VercelRegion = 'iad1';
export const MAX_QUEUE_IDEMPOTENCY_KEY_LENGTH = 256;

export function resolveDroidQueueRegion(region?: VercelRegion): VercelRegion {
  const configured = region?.trim() || process.env.VERCEL_REGION?.trim();
  return (configured || DEFAULT_DROID_QUEUE_REGION) as VercelRegion;
}

export const droidQueueDispatchKindSchema = z.enum([
  'deployment.error',
  'sandbox.session.expiring',
  'droid.run',
]);

export type DroidQueueDispatchKind = z.infer<typeof droidQueueDispatchKindSchema>;

export const droidQueueMessageSchema = z.object({
  kind: droidQueueDispatchKindSchema,
  stepKey: z.string().min(1).max(MAX_QUEUE_IDEMPOTENCY_KEY_LENGTH),
  scenario: z.enum(['bug-fix', 'preview-self-heal']).default('bug-fix'),
  prompt: z.string().min(1),
  autonomy: droidAutonomyLevelSchema.default('low'),
  deploymentId: z.string().min(1).optional(),
  sandboxId: z.string().min(1).optional(),
  sessionId: z.string().min(1).optional(),
  traceId: z.string().min(1).optional(),
  enqueuedAt: z.iso.datetime(),
});

export type DroidQueueMessage = z.infer<typeof droidQueueMessageSchema>;

export interface EnqueueDroidRunInput {
  readonly kind: DroidQueueDispatchKind;
  readonly prompt: string;
  readonly scenario?: 'bug-fix' | 'preview-self-heal';
  readonly autonomy?: 'off' | 'low' | 'medium' | 'high';
  readonly stepKey?: string;
  readonly sessionId?: string;
  readonly callId?: string;
  readonly deploymentId?: string;
  readonly sandboxId?: string;
  readonly traceId?: string;
  readonly enqueuedAt?: string;
}

export interface EnqueueDroidRunOptions {
  readonly topic?: string;
  readonly region?: VercelRegion;
  readonly delaySeconds?: number;
  readonly retentionSeconds?: number;
  readonly headers?: Record<string, string>;
  readonly producer?: Pick<QueueProducer, 'send'>;
}

export interface EnqueueDroidRunResult {
  readonly topic: string;
  readonly stepKey: string;
  readonly idempotencyKey: string;
  readonly messageId: string | null;
  readonly payload: DroidQueueMessage;
}

/**
 * Enqueues a durable Vesper Droid task onto Vercel Queues (`@vercel/queue`)
 * keyed by `stepKey` as the queue `idempotencyKey` so webhook bursts
 * (`deployment.error`, `sandbox.session.expiring`) deduplicate cleanly.
 */
export async function enqueueDroidRun(
  input: EnqueueDroidRunInput,
  options: EnqueueDroidRunOptions = {},
): Promise<EnqueueDroidRunResult> {
  const topic =
    options.topic ??
    process.env.VERCEL_QUEUE_TOPIC?.trim() ??
    DEFAULT_DROID_DISPATCH_TOPIC;

  const computedStepKey =
    input.stepKey?.trim() ||
    computeWorkflowStepKey({
      sessionId: input.sessionId ?? input.deploymentId ?? input.sandboxId ?? input.kind,
      callId: input.callId ?? `${input.kind}:${input.deploymentId ?? input.sandboxId ?? 'run'}`,
      task: input.prompt,
    });

  const idempotencyKey = computedStepKey.slice(0, MAX_QUEUE_IDEMPOTENCY_KEY_LENGTH);

  const payload = droidQueueMessageSchema.parse({
    kind: input.kind,
    stepKey: idempotencyKey,
    scenario:
      input.scenario ??
      (input.kind === 'deployment.error' ? 'preview-self-heal' : 'bug-fix'),
    prompt: input.prompt,
    autonomy: input.autonomy ?? 'low',
    ...(input.deploymentId ? { deploymentId: input.deploymentId } : {}),
    ...(input.sandboxId ? { sandboxId: input.sandboxId } : {}),
    ...(input.sessionId ? { sessionId: input.sessionId } : {}),
    ...(input.traceId ? { traceId: input.traceId } : {}),
    enqueuedAt: input.enqueuedAt ?? new Date().toISOString(),
  });

  const sendOptions: SendOptions = {
    idempotencyKey,
    ...(options.delaySeconds !== undefined ? { delaySeconds: options.delaySeconds } : {}),
    ...(options.retentionSeconds !== undefined
      ? { retentionSeconds: options.retentionSeconds }
      : {}),
    headers: {
      'x-vesper-step-key': idempotencyKey,
      'x-vesper-dispatch-kind': payload.kind,
      ...(options.headers ?? {}),
    },
  };

  const producer: Pick<QueueProducer, 'send'> =
    options.producer ??
    new QueueClient({ region: resolveDroidQueueRegion(options.region) });
  const result: SendResult<DroidQueueMessage> = await producer.send(
    topic,
    payload,
    sendOptions,
  );

  return {
    topic,
    stepKey: idempotencyKey,
    idempotencyKey,
    messageId: result.messageId,
    payload,
  };
}

export class InvalidDroidQueueMessageError extends Error {
  readonly issues: ReadonlyArray<z.core.$ZodIssue>;

  constructor(issues: ReadonlyArray<z.core.$ZodIssue>) {
    super(`Invalid Vesper queue payload: ${issues.map((i) => i.message).join('; ')}`);
    this.name = 'InvalidDroidQueueMessageError';
    this.issues = issues;
  }
}

export interface CreateDroidQueueConsumerOptions {
  readonly region?: VercelRegion;
  readonly visibilityTimeoutSeconds?: number;
  readonly retry?: RetryHandler;
  readonly consumer?: Pick<QueueConsumer, 'handleCallback'>;
}

/**
 * Default retry strategy for Vesper queue consumers: acknowledges malformed
 * payloads immediately so poison messages never loop, and applies bounded
 * exponential backoff for transient downstream failures.
 */
export function defaultDroidQueueRetryHandler(
  error: unknown,
  metadata: MessageMetadata,
): RetryDirective | undefined {
  if (error instanceof InvalidDroidQueueMessageError) {
    return { acknowledge: true };
  }
  const attempt = Math.max(1, metadata.deliveryCount);
  const afterSeconds = Math.min(300, 10 * 2 ** (attempt - 1));
  return { afterSeconds };
}

/**
 * Creates a typed Vercel Queues (`@vercel/queue`) Web API callback handler
 * that validates each incoming CloudEvent message against
 * `droidQueueMessageSchema` before executing the Droid dispatch handler.
 */
export function createDroidQueueConsumer(
  onMessage: (message: DroidQueueMessage, metadata: MessageMetadata) => Promise<void> | void,
  options: CreateDroidQueueConsumerOptions = {},
): (requestOrEvent: Request | { request: Request }) => Promise<Response> {
  const validatedHandler: MessageHandler<unknown> = async (rawPayload, metadata) => {
    const parsed = droidQueueMessageSchema.safeParse(rawPayload);
    if (!parsed.success) {
      throw new InvalidDroidQueueMessageError(parsed.error.issues);
    }
    await onMessage(parsed.data, metadata);
  };

  const callbackOptions = {
    visibilityTimeoutSeconds: options.visibilityTimeoutSeconds ?? 300,
    retry: options.retry ?? defaultDroidQueueRetryHandler,
  };

  const consumer: Pick<QueueConsumer, 'handleCallback'> =
    options.consumer ??
    new QueueClient({ region: resolveDroidQueueRegion(options.region) });

  return consumer.handleCallback(validatedHandler, callbackOptions);
}
