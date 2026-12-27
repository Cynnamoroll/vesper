import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';

export type DroidCheckpointStatus =
  | 'running'
  | 'paused_approval'
  | 'hibernated'
  | 'completed'
  | 'failed';

export interface DroidPendingApprovalCheckpoint {
  readonly correlationId: string;
  readonly toolCallId: string;
  readonly toolName: string;
  readonly input?: unknown;
  readonly status: 'pending' | 'approved' | 'denied';
  readonly outcome?: string | null;
  readonly reason?: string | null;
  readonly requestedAt: string;
  readonly resolvedAt?: string | null;
}

export interface DroidCheckpointUsage {
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly totalTokens: number;
}

export interface DroidWorkflowCheckpoint {
  readonly stepKey: string;
  readonly runId: string;
  readonly sessionId: string;
  readonly sandboxId: string | null;
  readonly commitSha: string | null;
  readonly diff?: string | null;
  readonly branch?: string | null;
  readonly prUrl?: string | null;
  readonly pendingApproval: DroidPendingApprovalCheckpoint | null;
  readonly status: DroidCheckpointStatus;
  readonly traceId: string | null;
  readonly usage?: DroidCheckpointUsage | null;
  readonly sideEffectKeys?: ReadonlyArray<string>;
  readonly summary?: string | null;
  readonly error?: string | null;
  readonly updatedAt: string;
}

export interface DroidCheckpointStore {
  get(stepKey: string): Promise<DroidWorkflowCheckpoint | undefined>;
  set(checkpoint: DroidWorkflowCheckpoint): Promise<DroidWorkflowCheckpoint>;
  update(
    stepKey: string,
    updater: (current: DroidWorkflowCheckpoint | undefined) => DroidWorkflowCheckpoint,
  ): Promise<DroidWorkflowCheckpoint>;
  delete(stepKey: string): Promise<void>;
  list(): Promise<ReadonlyArray<DroidWorkflowCheckpoint>>;
  findBySessionId(sessionId: string): Promise<DroidWorkflowCheckpoint | undefined>;
  findBySandboxId(sandboxId: string): Promise<DroidWorkflowCheckpoint | undefined>;
}

/**
 * Computes a deterministic, idempotent step key for a durable `droid_run`
 * invocation so workflow replays and restarts correlate to the same checkpoint.
 */
export function computeWorkflowStepKey(params: {
  readonly sessionId: string;
  readonly callId: string;
  readonly task?: string;
}): string {
  const digest = createHash('sha256')
    .update(`${params.sessionId}:${params.callId}:${params.task ?? ''}`)
    .digest('hex')
    .slice(0, 24);
  return `droid_step_${digest}`;
}

interface PersistedCheckpointFile {
  readonly version: 1;
  readonly checkpoints: Record<string, DroidWorkflowCheckpoint>;
}

/**
 * Local/reference file-backed checkpoint store using atomic temp-file rename
 * writes. Suitable for local development and single-process testing; production
 * multi-instance serverless deployments should supply a shared
 * `DroidCheckpointStore` backed by Postgres, Redis, or Vercel KV/Blob.
 */
export class FileDroidCheckpointStore implements DroidCheckpointStore {
  readonly filePath: string;
  private writeQueue: Promise<unknown> = Promise.resolve();

  constructor(filePath: string) {
    this.filePath = resolve(filePath);
  }

  async get(stepKey: string): Promise<DroidWorkflowCheckpoint | undefined> {
    const data = await this.readAll();
    return data.checkpoints[stepKey];
  }

  async set(checkpoint: DroidWorkflowCheckpoint): Promise<DroidWorkflowCheckpoint> {
    return this.enqueueWrite(async () => {
      const data = await this.readAll();
      const stored: DroidWorkflowCheckpoint = {
        ...checkpoint,
        updatedAt: checkpoint.updatedAt || new Date().toISOString(),
      };
      data.checkpoints[stored.stepKey] = stored;
      await this.writeAll(data);
      return stored;
    });
  }

  async update(
    stepKey: string,
    updater: (current: DroidWorkflowCheckpoint | undefined) => DroidWorkflowCheckpoint,
  ): Promise<DroidWorkflowCheckpoint> {
    return this.enqueueWrite(async () => {
      const data = await this.readAll();
      const next = updater(data.checkpoints[stepKey]);
      const stored: DroidWorkflowCheckpoint = {
        ...next,
        stepKey,
        updatedAt: next.updatedAt || new Date().toISOString(),
      };
      data.checkpoints[stepKey] = stored;
      await this.writeAll(data);
      return stored;
    });
  }

  async delete(stepKey: string): Promise<void> {
    await this.enqueueWrite(async () => {
      const data = await this.readAll();
      if (stepKey in data.checkpoints) {
        delete data.checkpoints[stepKey];
        await this.writeAll(data);
      }
    });
  }

  async list(): Promise<ReadonlyArray<DroidWorkflowCheckpoint>> {
    const data = await this.readAll();
    return Object.values(data.checkpoints);
  }

  async findBySessionId(
    sessionId: string,
  ): Promise<DroidWorkflowCheckpoint | undefined> {
    const all = await this.list();
    return all
      .filter((entry) => entry.sessionId === sessionId)
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))[0];
  }

  async findBySandboxId(
    sandboxId: string,
  ): Promise<DroidWorkflowCheckpoint | undefined> {
    const all = await this.list();
    return all
      .filter((entry) => entry.sandboxId === sandboxId)
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))[0];
  }

  private enqueueWrite<T>(operation: () => Promise<T>): Promise<T> {
    const result = this.writeQueue.then(operation, operation);
    this.writeQueue = result.then(
      () => undefined,
      () => undefined,
    );
    return result;
  }

  private async readAll(): Promise<PersistedCheckpointFile> {
    try {
      const raw = await readFile(this.filePath, 'utf8');
      const parsed = JSON.parse(raw) as Partial<PersistedCheckpointFile>;
      if (
        parsed &&
        typeof parsed === 'object' &&
        parsed.checkpoints &&
        typeof parsed.checkpoints === 'object'
      ) {
        return {
          version: 1,
          checkpoints: { ...parsed.checkpoints },
        };
      }
      return { version: 1, checkpoints: {} };
    } catch (error) {
      if ((error as NodeJS.ErrnoException)?.code === 'ENOENT') {
        return { version: 1, checkpoints: {} };
      }
      throw error;
    }
  }

  private async writeAll(data: PersistedCheckpointFile): Promise<void> {
    await mkdir(dirname(this.filePath), { recursive: true });
    const tmpPath = `${this.filePath}.${randomUUID()}.tmp`;
    await writeFile(tmpPath, JSON.stringify(data, null, 2), 'utf8');
    await rename(tmpPath, this.filePath);
  }
}

/**
 * In-memory checkpoint store for lightweight unit testing or ephemeral runs.
 */
export class MemoryDroidCheckpointStore implements DroidCheckpointStore {
  private readonly records = new Map<string, DroidWorkflowCheckpoint>();

  async get(stepKey: string): Promise<DroidWorkflowCheckpoint | undefined> {
    return this.records.get(stepKey);
  }

  async set(checkpoint: DroidWorkflowCheckpoint): Promise<DroidWorkflowCheckpoint> {
    const stored: DroidWorkflowCheckpoint = {
      ...checkpoint,
      updatedAt: checkpoint.updatedAt || new Date().toISOString(),
    };
    this.records.set(stored.stepKey, stored);
    return stored;
  }

  async update(
    stepKey: string,
    updater: (current: DroidWorkflowCheckpoint | undefined) => DroidWorkflowCheckpoint,
  ): Promise<DroidWorkflowCheckpoint> {
    const next = updater(this.records.get(stepKey));
    const stored: DroidWorkflowCheckpoint = {
      ...next,
      stepKey,
      updatedAt: next.updatedAt || new Date().toISOString(),
    };
    this.records.set(stepKey, stored);
    return stored;
  }

  async delete(stepKey: string): Promise<void> {
    this.records.delete(stepKey);
  }

  async list(): Promise<ReadonlyArray<DroidWorkflowCheckpoint>> {
    return [...this.records.values()];
  }

  async findBySessionId(
    sessionId: string,
  ): Promise<DroidWorkflowCheckpoint | undefined> {
    return [...this.records.values()]
      .filter((entry) => entry.sessionId === sessionId)
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))[0];
  }

  async findBySandboxId(
    sandboxId: string,
  ): Promise<DroidWorkflowCheckpoint | undefined> {
    return [...this.records.values()]
      .filter((entry) => entry.sandboxId === sandboxId)
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))[0];
  }
}

let defaultCheckpointStore: DroidCheckpointStore | undefined;

/**
 * Returns the process-level default checkpoint store (`FileDroidCheckpointStore`).
 * Respects `VESPER_CHECKPOINT_FILE` when set, uses `/tmp/vesper-checkpoints.json`
 * on read-only serverless runtimes (`VERCEL=1` / Lambda), and defaults to
 * `.vesper/checkpoints.json` locally. For multi-instance production durability,
 * inject a shared store via `setDefaultCheckpointStore(...)`.
 */
export function getDefaultCheckpointStore(): DroidCheckpointStore {
  if (!defaultCheckpointStore) {
    const configuredPath = process.env.VESPER_CHECKPOINT_FILE;
    const defaultPath =
      configuredPath && configuredPath.trim().length > 0
        ? configuredPath
        : process.env.VERCEL === '1' || process.env.AWS_LAMBDA_FUNCTION_NAME
          ? join(tmpdir(), 'vesper-checkpoints.json')
          : resolve(process.cwd(), '.vesper', 'checkpoints.json');
    defaultCheckpointStore = new FileDroidCheckpointStore(defaultPath);
  }
  return defaultCheckpointStore;
}

/**
 * Overrides the default checkpoint store (useful in tests or custom hosts).
 */
export function setDefaultCheckpointStore(store: DroidCheckpointStore | undefined): void {
  defaultCheckpointStore = store;
}
