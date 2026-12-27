import {
  createDroidQueueConsumer,
  type DroidQueueMessage,
} from '@vesper/eve-extension-droid/runtime';
import {
  createDemoCheckpointStore,
  startDurableDemoRun,
} from '@/lib/vesper-demo-engine';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

/**
 * Processes a validated Vesper queue message delivered by `@vercel/queue`.
 * Decouples webhook bursts (`deployment.error`, `sandbox.session.expiring`)
 * from long-running Factory Droid durable workflow execution.
 */
export async function processDroidDispatchQueueMessage(
  message: DroidQueueMessage,
  options: { readonly stateDir?: string } = {},
): Promise<void> {
  if (message.kind === 'sandbox.session.expiring' && message.sandboxId) {
    const store = createDemoCheckpointStore(options.stateDir);
    const existing = await store.findBySandboxId(message.sandboxId);
    if (existing) {
      await store.update(existing.stepKey, (current) => ({
        ...(current ?? existing),
        status: 'hibernated',
        updatedAt: new Date().toISOString(),
      }));
    }
    return;
  }

  await startDurableDemoRun({
    scenario: message.scenario,
    prompt: message.prompt,
    autonomy: message.autonomy,
    ...(message.deploymentId ? { deploymentId: message.deploymentId } : {}),
    ...(options.stateDir ? { stateDir: options.stateDir } : {}),
  });
}

export const POST = createDroidQueueConsumer(
  async (message) => {
    await processDroidDispatchQueueMessage(message);
  },
  {
    visibilityTimeoutSeconds: 300,
  },
);
