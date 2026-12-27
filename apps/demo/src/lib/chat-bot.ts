import { createGitHubAdapter } from '@chat-adapter/github';
import { createLinearAdapter } from '@chat-adapter/linear';
import { createSlackAdapter } from '@chat-adapter/slack';
import {
  Actions,
  Button,
  Card,
  CardText,
  Chat,
  type ActionEvent,
  type CardElement,
  type Lock,
  type Message,
  type QueueEntry,
  type StateAdapter,
  type Thread,
} from 'chat';
import {
  approveDurableDemoRun,
  startDurableDemoRun,
  steerDurableDemoRun,
  type VesperRunRecord,
  type VesperScenarioId,
} from './vesper-demo-engine';

export const VESPER_CHAT_ACTION_IDS = {
  approveOnce: 'vesper_approve_once',
  deny: 'vesper_deny',
} as const;

export interface VesperThreadState {
  readonly runId?: string;
  readonly scenario?: VesperScenarioId;
  readonly platform?: SupportedChatPlatform;
}

export interface VesperChatRunService {
  startRun(params: {
    readonly scenario: VesperScenarioId;
    readonly prompt: string;
    readonly autonomy?: 'low' | 'medium';
  }): Promise<VesperRunRecord>;
  steerRun(params: {
    readonly runId: string;
    readonly message: string;
    readonly author: string;
    readonly channel: 'slack' | 'github' | 'web' | 'linear';
  }): Promise<VesperRunRecord>;
  approveRun(params: {
    readonly runId: string;
    readonly decision: 'allow' | 'deny';
    readonly actor: string;
  }): Promise<VesperRunRecord>;
}

/**
 * Lightweight in-memory `StateAdapter` implementing the full Vercel Chat SDK
 * contract for local development, deterministic unit tests, and zero-config
 * serverless demos. Swap in `@chat-adapter/state-redis` in multi-instance prod.
 */
export function createInMemoryChatState(): StateAdapter {
  const kv = new Map<string, { value: unknown; expiresAt?: number }>();
  const lists = new Map<string, unknown[]>();
  const queues = new Map<string, QueueEntry[]>();
  const locks = new Map<string, Lock>();
  const subscriptions = new Set<string>();

  const isExpired = (entry?: { expiresAt?: number }) =>
    entry?.expiresAt !== undefined && entry.expiresAt <= Date.now();

  return {
    async connect() {},
    async disconnect() {},

    async acquireLock(threadId: string, ttlMs: number): Promise<Lock | null> {
      const existing = locks.get(threadId);
      if (existing && existing.expiresAt > Date.now()) {
        return null;
      }
      const lock: Lock = {
        threadId,
        token: `${Date.now()}-${Math.random().toString(36).slice(2)}`,
        expiresAt: Date.now() + ttlMs,
      };
      locks.set(threadId, lock);
      return lock;
    },

    async extendLock(lock: Lock, ttlMs: number): Promise<boolean> {
      const existing = locks.get(lock.threadId);
      if (!existing || existing.token !== lock.token || existing.expiresAt <= Date.now()) {
        return false;
      }
      locks.set(lock.threadId, { ...existing, expiresAt: Date.now() + ttlMs });
      return true;
    },

    async releaseLock(lock: Lock): Promise<void> {
      const existing = locks.get(lock.threadId);
      if (existing && existing.token === lock.token) {
        locks.delete(lock.threadId);
      }
    },

    async forceReleaseLock(threadId: string): Promise<void> {
      locks.delete(threadId);
    },

    async get<T = unknown>(key: string): Promise<T | null> {
      const entry = kv.get(key);
      if (!entry || isExpired(entry)) {
        kv.delete(key);
        return null;
      }
      return entry.value as T;
    },

    async set<T = unknown>(key: string, value: T, ttlMs?: number): Promise<void> {
      kv.set(key, {
        value,
        ...(ttlMs !== undefined ? { expiresAt: Date.now() + ttlMs } : {}),
      });
    },

    async setIfNotExists(key: string, value: unknown, ttlMs?: number): Promise<boolean> {
      const existing = kv.get(key);
      if (existing && !isExpired(existing)) {
        return false;
      }
      kv.set(key, {
        value,
        ...(ttlMs !== undefined ? { expiresAt: Date.now() + ttlMs } : {}),
      });
      return true;
    },

    async setMax(key: string, value: number, ttlMs?: number): Promise<void> {
      const current = await this.get<number>(key);
      const next = current !== null && current > value ? current : value;
      await this.set(key, next, ttlMs);
    },

    async delete(key: string): Promise<void> {
      kv.delete(key);
      lists.delete(key);
    },

    async appendToList(
      key: string,
      value: unknown,
      options?: { maxLength?: number; ttlMs?: number },
    ): Promise<void> {
      const arr = lists.get(key) ?? [];
      arr.push(value);
      if (options?.maxLength && arr.length > options.maxLength) {
        arr.splice(0, arr.length - options.maxLength);
      }
      lists.set(key, arr);
    },

    async getList<T = unknown>(key: string): Promise<T[]> {
      return [...((lists.get(key) as T[] | undefined) ?? [])];
    },

    async enqueue(threadId: string, entry: QueueEntry, maxSize: number): Promise<number> {
      const arr = queues.get(threadId) ?? [];
      if (arr.length < maxSize) {
        arr.push(entry);
      }
      queues.set(threadId, arr);
      return arr.length;
    },

    async dequeue(threadId: string): Promise<QueueEntry | null> {
      const arr = queues.get(threadId);
      if (!arr || arr.length === 0) return null;
      return arr.shift() ?? null;
    },

    async queueDepth(threadId: string): Promise<number> {
      return queues.get(threadId)?.length ?? 0;
    },

    async subscribe(threadId: string): Promise<void> {
      subscriptions.add(threadId);
    },

    async unsubscribe(threadId: string): Promise<void> {
      subscriptions.delete(threadId);
    },

    async isSubscribed(threadId: string): Promise<boolean> {
      return subscriptions.has(threadId);
    },
  };
}

/**
 * Builds a Vercel Chat SDK interactive HITL approval card rendered natively
 * as Slack Block Kit buttons and GitHub Markdown fallback.
 */
export function buildVesperApprovalCard(run: VesperRunRecord): CardElement {
  const command = run.pendingApproval?.actionCommand ?? 'git push';
  const reason =
    run.pendingApproval?.reason ??
    'Sensitive action requires explicit human confirmation.';

  return Card({
    title: `Approval Required · ${run.runId}`,
    subtitle: `${run.title} · Persisted across restarts`,
    children: [
      CardText(`Command: \`$ ${command}\``),
      CardText(reason),
      CardText(`Trace: \`${run.traceId}\` · Branch: \`${run.branch}\``),
      Actions([
        Button({
          id: VESPER_CHAT_ACTION_IDS.approveOnce,
          label: 'Approve Once',
          style: 'primary',
          value: run.runId,
        }),
        Button({
          id: VESPER_CHAT_ACTION_IDS.deny,
          label: 'Deny',
          style: 'danger',
          value: run.runId,
        }),
      ]),
    ],
  });
}

function inferScenarioFromText(text: string): VesperScenarioId {
  return /preview|deploy|migration|dpl_/i.test(text)
    ? 'preview-self-heal'
    : 'bug-fix';
}

function defaultChatRunService(stateDir?: string): VesperChatRunService {
  return {
    startRun(params) {
      return startDurableDemoRun({
        scenario: params.scenario,
        prompt: params.prompt,
        autonomy: params.autonomy ?? 'low',
        stateDir,
      });
    },
    steerRun(params) {
      return steerDurableDemoRun({
        runId: params.runId,
        message: params.message,
        author: params.author,
        channel: params.channel,
        stateDir,
      });
    },
    approveRun(params) {
      return approveDurableDemoRun({
        runId: params.runId,
        decision: params.decision,
        actor: params.actor,
        stateDir,
      });
    },
  };
}

export interface CreateVesperChatBotOptions {
  readonly state?: StateAdapter;
  readonly stateDir?: string;
  readonly runService?: VesperChatRunService;
  readonly slack?: {
    readonly botToken?: string;
    readonly signingSecret?: string;
  };
  readonly github?: {
    readonly token?: string;
    readonly webhookSecret?: string;
    readonly userName?: string;
  };
  readonly linear?: {
    readonly apiKey?: string;
    readonly webhookSecret?: string;
    readonly userName?: string;
  };
}

export interface VesperChatHandlers {
  handleMention(thread: Thread<VesperThreadState>, message: Message): Promise<VesperRunRecord>;
  handleSubscribedMessage(
    thread: Thread<VesperThreadState>,
    message: Message,
  ): Promise<VesperRunRecord | null>;
  handleApprovalAction(event: ActionEvent): Promise<VesperRunRecord | null>;
}

function resolveChatPlatform(adapterName: string): SupportedChatPlatform {
  if (adapterName === 'github') return 'github';
  if (adapterName === 'linear') return 'linear';
  return 'slack';
}

const REQUIRED_PLATFORM_ENV_HINTS: Record<SupportedChatPlatform, string> = {
  slack: 'SLACK_BOT_TOKEN and SLACK_SIGNING_SECRET',
  github: 'GITHUB_TOKEN and GITHUB_WEBHOOK_SECRET',
  linear: 'LINEAR_API_KEY and LINEAR_WEBHOOK_SECRET',
};

/**
 * Configures a Vercel Chat SDK (`chat`) bot backed by `@chat-adapter/slack`,
 * `@chat-adapter/github`, and `@chat-adapter/linear` wired directly to Vesper's
 * durable `droid_run` checkpoints, thread steering, and per-person HITL
 * approval actions. Platforms without explicit credentials/signing secrets are
 * omitted so webhook handlers fail closed instead of using placeholder secrets.
 */
export function createVesperChatBot(options: CreateVesperChatBotOptions = {}) {
  const state = options.state ?? createInMemoryChatState();
  const runService = options.runService ?? defaultChatRunService(options.stateDir);

  const slackBotToken = (options.slack?.botToken ?? process.env.SLACK_BOT_TOKEN)?.trim();
  const slackSigningSecret = (
    options.slack?.signingSecret ?? process.env.SLACK_SIGNING_SECRET
  )?.trim();

  const githubToken = (options.github?.token ?? process.env.GITHUB_TOKEN)?.trim();
  const githubWebhookSecret = (
    options.github?.webhookSecret ?? process.env.GITHUB_WEBHOOK_SECRET
  )?.trim();

  const linearApiKey = (options.linear?.apiKey ?? process.env.LINEAR_API_KEY)?.trim();
  const linearWebhookSecret = (
    options.linear?.webhookSecret ?? process.env.LINEAR_WEBHOOK_SECRET
  )?.trim();

  const adapters: Partial<{
    slack: ReturnType<typeof createSlackAdapter>;
    github: ReturnType<typeof createGitHubAdapter>;
    linear: ReturnType<typeof createLinearAdapter>;
  }> = {};

  const configuredPlatforms = new Set<SupportedChatPlatform>();

  if (slackBotToken && slackSigningSecret) {
    adapters.slack = createSlackAdapter({
      botToken: slackBotToken,
      signingSecret: slackSigningSecret,
      userName: 'vesper',
    });
    configuredPlatforms.add('slack');
  }

  if (githubToken && githubWebhookSecret) {
    adapters.github = createGitHubAdapter({
      token: githubToken,
      webhookSecret: githubWebhookSecret,
      userName: options.github?.userName ?? process.env.GITHUB_BOT_USERNAME ?? 'vesper',
    });
    configuredPlatforms.add('github');
  }

  if (linearApiKey && linearWebhookSecret) {
    adapters.linear = createLinearAdapter({
      apiKey: linearApiKey,
      webhookSecret: linearWebhookSecret,
      userName: options.linear?.userName ?? process.env.LINEAR_BOT_USERNAME ?? 'vesper',
    });
    configuredPlatforms.add('linear');
  }

  const bot = new Chat<typeof adapters, VesperThreadState>({
    userName: 'vesper',
    adapters,
    state,
    logger: 'silent',
  });

  const handlers: VesperChatHandlers = {
    async handleMention(thread, message) {
      await thread.subscribe();
      const prompt = message.text.replace(/@vesper\b/gi, '').trim() || message.text.trim();
      const scenario = inferScenarioFromText(prompt);
      const platform = resolveChatPlatform(thread.adapter.name);

      const run = await runService.startRun({
        scenario,
        prompt: prompt || 'Investigate failing check and prepare verified patch.',
        autonomy: 'low',
      });

      await thread.setState({
        runId: run.runId,
        scenario: run.scenario,
        platform,
      });

      await thread.post(buildVesperApprovalCard(run));
      return run;
    },

    async handleSubscribedMessage(thread, message) {
      const currentState = await thread.state;
      const runId = currentState?.runId;
      if (!runId) {
        await thread.post(
          'No active Vesper run is attached to this thread yet. Mention `@vesper` with a task to launch one.',
        );
        return null;
      }

      const channel = resolveChatPlatform(thread.adapter.name);
      const author = message.author.userName || message.author.fullName || message.author.userId;

      const updated = await runService.steerRun({
        runId,
        message: message.text,
        author,
        channel,
      });

      await thread.post(
        `Added steering note to \`${updated.runId}\` (${channel}) from @${author}.`,
      );
      return updated;
    },

    async handleApprovalAction(event) {
      const decision: 'allow' | 'deny' =
        event.actionId === VESPER_CHAT_ACTION_IDS.approveOnce ? 'allow' : 'deny';
      const threadState = event.thread ? await event.thread.state : null;
      const runId = event.value?.trim() || (threadState as VesperThreadState | null)?.runId;

      if (!runId) {
        if (event.thread) {
          await event.thread.post('Unable to resolve Vesper runId for this approval action.');
        }
        return null;
      }

      const actor = event.user.userName || event.user.fullName || event.user.userId;
      const updated = await runService.approveRun({
        runId,
        decision,
        actor,
      });

      if (event.thread) {
        if (decision === 'allow') {
          await event.thread.post(
            `Approved once by @${actor}. Resumed \`${updated.runId}\` via \`resumeSession()\` -> \`${updated.status}\` (trace \`${updated.traceId}\`${updated.prUrl ? `, PR: ${updated.prUrl}` : ''}).`,
          );
        } else {
          await event.thread.post(
            `Denied by @${actor}. Mapped \`${updated.runId}\` to \`ToolConfirmationOutcome.Cancel\`; local patch remains preserved in checkpoint.`,
          );
        }
      }

      return updated;
    },
  };

  bot.onNewMention(async (thread, message) => {
    await handlers.handleMention(thread, message);
  });

  bot.onSubscribedMessage(async (thread, message) => {
    await handlers.handleSubscribedMessage(thread, message);
  });

  bot.onAction(
    [VESPER_CHAT_ACTION_IDS.approveOnce, VESPER_CHAT_ACTION_IDS.deny],
    async (event) => {
      await handlers.handleApprovalAction(event);
    },
  );

  return {
    bot,
    handlers,
    state,
    configuredPlatforms: configuredPlatforms as ReadonlySet<SupportedChatPlatform>,
  };
}

let cachedBot: ReturnType<typeof createVesperChatBot> | null = null;

export function getVesperChatBot() {
  if (!cachedBot) {
    cachedBot = createVesperChatBot();
  }
  return cachedBot;
}

export type SupportedChatPlatform = 'slack' | 'github' | 'linear';

export function isSupportedChatPlatform(value: string): value is SupportedChatPlatform {
  return value === 'slack' || value === 'github' || value === 'linear';
}

export async function handleVesperChatWebhook(
  platform: string,
  request: Request,
  instance = getVesperChatBot(),
): Promise<Response> {
  if (!isSupportedChatPlatform(platform)) {
    return Response.json(
      { error: `Unsupported Chat SDK platform "${platform}". Supported: slack, github, linear.` },
      { status: 404 },
    );
  }
  const webhookHandler = instance.bot.webhooks[platform];
  if (!instance.configuredPlatforms.has(platform) || !webhookHandler) {
    return Response.json(
      {
        error: `Chat webhook for "${platform}" is not configured. Set ${REQUIRED_PLATFORM_ENV_HINTS[platform]}.`,
      },
      { status: 503 },
    );
  }
  return webhookHandler(request);
}
