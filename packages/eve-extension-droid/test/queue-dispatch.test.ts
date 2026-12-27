import type { MessageHandler, MessageMetadata, SendOptions } from '@vercel/queue';
import { describe, expect, it, vi } from 'vitest';
import {
  createDroidQueueConsumer,
  DEFAULT_DROID_DISPATCH_TOPIC,
  defaultDroidQueueRetryHandler,
  enqueueDroidRun,
  InvalidDroidQueueMessageError,
  type DroidQueueMessage,
} from '../extension/lib/queue-dispatch.js';

describe('@vercel/queue durable dispatch producer & consumer', () => {
  it('enqueues deployment.error bursts with deterministic stepKey as idempotencyKey', async () => {
    const sent: Array<{
      topic: string;
      payload: unknown;
      options: SendOptions | undefined;
    }> = [];

    const producer = {
      send: vi.fn(async <T>(topic: string, payload: T, options?: SendOptions) => {
        sent.push({ topic, payload, options });
        return { messageId: 'vqs_msg_01' };
      }),
    };

    const first = await enqueueDroidRun(
      {
        kind: 'deployment.error',
        deploymentId: 'dpl_9x81a2',
        prompt: 'Self-heal failing preview deployment dpl_9x81a2',
        autonomy: 'low',
      },
      { producer },
    );

    const second = await enqueueDroidRun(
      {
        kind: 'deployment.error',
        deploymentId: 'dpl_9x81a2',
        prompt: 'Self-heal failing preview deployment dpl_9x81a2',
        autonomy: 'low',
      },
      { producer },
    );

    expect(first.topic).toBe(DEFAULT_DROID_DISPATCH_TOPIC);
    expect(first.messageId).toBe('vqs_msg_01');
    expect(first.stepKey).toBe(second.stepKey);
    expect(first.idempotencyKey).toBe(first.stepKey);
    expect(first.payload.scenario).toBe('preview-self-heal');
    expect(sent[0]?.options?.idempotencyKey).toBe(first.stepKey);
    expect(sent[0]?.options?.headers?.['x-vesper-step-key']).toBe(first.stepKey);
    expect(sent[0]?.options?.headers?.['x-vesper-dispatch-kind']).toBe('deployment.error');
  });

  it('validates payloads inside createDroidQueueConsumer and acknowledges poison messages without retry loops', async () => {
    let capturedHandler: MessageHandler<unknown> | null = null;
    const consumer = {
      handleCallback: vi.fn((handler: MessageHandler<unknown>) => {
        capturedHandler = handler;
        return async (_req: Request | { request: Request }) => new Response(null, { status: 204 });
      }),
    };

    const received: DroidQueueMessage[] = [];
    const routePost = createDroidQueueConsumer(
      async (message) => {
        received.push(message);
      },
      { consumer },
    );

    expect(typeof routePost).toBe('function');
    expect(capturedHandler).not.toBeNull();

    const metadata: MessageMetadata = {
      messageId: 'vqs_msg_02',
      deliveryCount: 1,
      createdAt: new Date(),
      expiresAt: new Date(Date.now() + 60_000),
      topicName: DEFAULT_DROID_DISPATCH_TOPIC,
      consumerGroup: 'vesper-droid',
      region: 'iad1',
    };

    await capturedHandler!(
      {
        kind: 'sandbox.session.expiring',
        stepKey: 'step_sbx_flush_01',
        scenario: 'bug-fix',
        prompt: 'Flush checkpoint before sandbox eviction',
        autonomy: 'low',
        sandboxId: 'sbx_vercel_99',
        enqueuedAt: new Date().toISOString(),
      },
      metadata,
    );

    expect(received).toHaveLength(1);
    expect(received[0]?.kind).toBe('sandbox.session.expiring');
    expect(received[0]?.sandboxId).toBe('sbx_vercel_99');

    await expect(
      capturedHandler!({ kind: 'unknown', prompt: '' }, metadata),
    ).rejects.toThrow(InvalidDroidQueueMessageError);

    const poisonDirective = defaultDroidQueueRetryHandler(
      new InvalidDroidQueueMessageError([]),
      metadata,
    );
    expect(poisonDirective).toEqual({ acknowledge: true });

    const transientDirective = defaultDroidQueueRetryHandler(
      new Error('transient upstream 503'),
      { ...metadata, deliveryCount: 3 },
    );
    expect(transientDirective).toEqual({ afterSeconds: 40 });
  });

  it('constructs default QueueClient with explicit region fallback without emitting a region warning', () => {
    const originalRegion = process.env.VERCEL_REGION;
    delete process.env.VERCEL_REGION;
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});

    try {
      const handler = createDroidQueueConsumer(async () => {});
      expect(typeof handler).toBe('function');
      expect(warnSpy).not.toHaveBeenCalled();
    } finally {
      warnSpy.mockRestore();
      if (originalRegion !== undefined) {
        process.env.VERCEL_REGION = originalRegion;
      }
    }
  });
});
