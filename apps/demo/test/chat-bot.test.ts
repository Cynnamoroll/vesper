import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { ActionEvent, CardElement, Message, Thread } from 'chat';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createVesperChatBot,
  handleVesperChatWebhook,
  VESPER_CHAT_ACTION_IDS,
  type VesperThreadState,
} from '../src/lib/chat-bot';

describe('Vercel Chat SDK bot (@chat-adapter/slack, @chat-adapter/github & @chat-adapter/linear)', () => {
  let stateDir: string;

  beforeEach(async () => {
    stateDir = await mkdtemp(join(tmpdir(), 'vesper-chat-test-'));
  });

  afterEach(async () => {
    await rm(stateDir, { recursive: true, force: true });
  });

  function createMockThread(platform: 'slack' | 'github' | 'linear') {
    let threadState: VesperThreadState | null = null;
    const posted: unknown[] = [];
    const subscribe = vi.fn(async () => {});
    const setState = vi.fn(async (next: VesperThreadState) => {
      threadState = { ...(threadState ?? {}), ...next };
    });
    const post = vi.fn(async (payload: unknown) => {
      posted.push(payload);
      return {} as never;
    });

    const thread = {
      id: `${platform}:C123:1700000000.001`,
      adapter: { name: platform },
      subscribe,
      setState,
      post,
      get state() {
        return Promise.resolve(threadState);
      },
    } as unknown as Thread<VesperThreadState>;

    return { thread, posted, subscribe, setState, post };
  }

  it('handles @vesper mention, posts interactive HITL Card, steers in thread, and resumes on Approve Once', async () => {
    const instance = createVesperChatBot({ stateDir });
    const mock = createMockThread('slack');

    // 1. Mention triggers durable bug-fix run and posts interactive Approval Card
    const mentionMsg = {
      id: 'msg_1',
      text: '@vesper fix the OAuth PKCE callback race',
      author: { userId: 'U_ALICE', userName: 'alice', fullName: 'Alice Staff' },
    } as unknown as Message;

    const run = await instance.handlers.handleMention(mock.thread, mentionMsg);
    expect(run.status).toBe('paused');
    expect(run.scenario).toBe('bug-fix');
    expect(mock.subscribe).toHaveBeenCalledTimes(1);
    expect(mock.posted).toHaveLength(1);

    const postedCard = mock.posted[0] as CardElement;
    expect(postedCard.type).toBe('card');
    expect(postedCard.title).toContain(run.runId);
    expect(JSON.stringify(postedCard)).toContain(VESPER_CHAT_ACTION_IDS.approveOnce);
    expect(JSON.stringify(postedCard)).toContain(VESPER_CHAT_ACTION_IDS.deny);

    // 2. Follow-up thread message appends durable steering instruction
    const steerMsg = {
      id: 'msg_2',
      text: 'Ensure concurrent callback test is included before push',
      author: { userId: 'U_BOB', userName: 'bob', fullName: 'Bob Reviewer' },
    } as unknown as Message;

    const steered = await instance.handlers.handleSubscribedMessage(mock.thread, steerMsg);
    expect(steered?.steeringMessages).toHaveLength(1);
    expect(steered?.steeringMessages[0]?.channel).toBe('slack');
    expect(steered?.steeringMessages[0]?.author).toBe('bob');

    // 3. Per-person Approve Once button resumes via resumeSession()
    const approveEvent = {
      actionId: VESPER_CHAT_ACTION_IDS.approveOnce,
      value: run.runId,
      thread: mock.thread,
      threadId: mock.thread.id,
      user: { userId: 'U_ALICE', userName: 'alice', fullName: 'Alice Staff' },
    } as unknown as ActionEvent;

    const completed = await instance.handlers.handleApprovalAction(approveEvent);
    expect(completed?.status).toBe('completed');
    expect(completed?.resumedFromCheckpoint).toBe(true);
    expect(completed?.pendingApproval?.decidedBy).toBe('alice');
    expect(String(mock.posted[mock.posted.length - 1])).toContain('Approved once by @alice');
    expect(String(mock.posted[mock.posted.length - 1])).toContain('resumeSession()');
  });

  it('handles preview self-heal mention on GitHub and Deny action mapping to Cancel', async () => {
    const instance = createVesperChatBot({ stateDir });
    const mock = createMockThread('github');

    const run = await instance.handlers.handleMention(mock.thread, {
      id: 'gh_1',
      text: '@vesper self-heal preview deployment dpl_9x81a2 migration error',
      author: { userId: 'GH_CAROL', userName: 'carol', fullName: 'Carol Maintainer' },
    } as unknown as Message);

    expect(run.scenario).toBe('preview-self-heal');
    expect(run.status).toBe('paused');

    const denied = await instance.handlers.handleApprovalAction({
      actionId: VESPER_CHAT_ACTION_IDS.deny,
      value: run.runId,
      thread: mock.thread,
      threadId: mock.thread.id,
      user: { userId: 'GH_CAROL', userName: 'carol', fullName: 'Carol Maintainer' },
    } as unknown as ActionEvent);

    expect(denied?.status).toBe('denied');
    expect(String(mock.posted[mock.posted.length - 1])).toContain('ToolConfirmationOutcome.Cancel');
  });

  it('handles @vesper mention, steering, and approval on Linear via @chat-adapter/linear', async () => {
    const instance = createVesperChatBot({ stateDir });
    const mock = createMockThread('linear');

    const run = await instance.handlers.handleMention(mock.thread, {
      id: 'lin_1',
      text: '@vesper investigate ENG-418 OAuth callback regression',
      author: { userId: 'LIN_DAVE', userName: 'dave', fullName: 'Dave Staff' },
    } as unknown as Message);

    expect(run.scenario).toBe('bug-fix');
    expect(run.status).toBe('paused');
    expect(mock.setState).toHaveBeenCalledWith(
      expect.objectContaining({ platform: 'linear', runId: run.runId }),
    );

    const steered = await instance.handlers.handleSubscribedMessage(mock.thread, {
      id: 'lin_2',
      text: 'Link the fix commit back to ENG-418',
      author: { userId: 'LIN_DAVE', userName: 'dave', fullName: 'Dave Staff' },
    } as unknown as Message);

    expect(steered?.steeringMessages).toHaveLength(1);
    expect(steered?.steeringMessages[0]?.channel).toBe('linear');
    expect(steered?.steeringMessages[0]?.author).toBe('dave');

    const completed = await instance.handlers.handleApprovalAction({
      actionId: VESPER_CHAT_ACTION_IDS.approveOnce,
      value: run.runId,
      thread: mock.thread,
      threadId: mock.thread.id,
      user: { userId: 'LIN_DAVE', userName: 'dave', fullName: 'Dave Staff' },
    } as unknown as ActionEvent);

    expect(completed?.status).toBe('completed');
    expect(completed?.pendingApproval?.decidedBy).toBe('dave');
  });

  it('fails closed with 503 when platform webhook secrets are unset, and verifies signatures when configured', async () => {
    const unconfigured = createVesperChatBot({ stateDir });

    const unknownRes = await handleVesperChatWebhook(
      'discord',
      new Request('http://localhost/api/chat/webhooks/discord', { method: 'POST' }),
      unconfigured,
    );
    expect(unknownRes.status).toBe(404);

    for (const platform of ['slack', 'github', 'linear'] as const) {
      const res = await handleVesperChatWebhook(
        platform,
        new Request(`http://localhost/api/chat/webhooks/${platform}`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ type: 'event_callback' }),
        }),
        unconfigured,
      );
      expect(res.status).toBe(503);
    }

    const configured = createVesperChatBot({
      stateDir,
      slack: {
        botToken: 'xoxb-test-token',
        signingSecret: 'test-slack-signing-secret',
      },
      github: {
        token: 'ghp_test_token',
        webhookSecret: 'test-github-webhook-secret',
      },
      linear: {
        apiKey: 'lin_api_test_key',
        webhookSecret: 'test-linear-webhook-secret',
      },
    });

    const unsignedSlackRes = await handleVesperChatWebhook(
      'slack',
      new Request('http://localhost/api/chat/webhooks/slack', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ type: 'event_callback' }),
      }),
      configured,
    );
    expect(unsignedSlackRes.status).toBe(401);

    const unsignedGhRes = await handleVesperChatWebhook(
      'github',
      new Request('http://localhost/api/chat/webhooks/github', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-github-event': 'issue_comment' },
        body: JSON.stringify({ action: 'created' }),
      }),
      configured,
    );
    expect(unsignedGhRes.status).toBe(401);

    const unsignedLinearRes = await handleVesperChatWebhook(
      'linear',
      new Request('http://localhost/api/chat/webhooks/linear', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ action: 'create', type: 'Comment' }),
      }),
      configured,
    );
    expect(unsignedLinearRes.status).toBe(400);
  });
});
