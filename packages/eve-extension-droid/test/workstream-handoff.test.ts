import type { ToolContext } from 'eve/tools';
import { describe, expect, it, vi } from 'vitest';
import {
  createFactoryWorkstreamBridge,
  createWorkstreamHandoffTool,
  workstreamHandoffInputSchema,
  type FactoryWorkstreamApiClient,
} from '../extension/tools/workstream_handoff.js';

function createMockToolContext(): ToolContext {
  return {
    sessionId: 'eve_sess_ws_01',
    callId: 'call_ws_01',
  } as unknown as ToolContext;
}

const EMPTY_PAGINATION = { hasMore: false, nextCursor: null };

describe('Factory Workstreams SDK bridge & workstream_handoff tool', () => {
  it('launches a Factory Workstream via createWorkstream and supports environment and computer targets', async () => {
    const mockClient: FactoryWorkstreamApiClient = {
      createWorkstream: vi.fn(async ({ body }) => ({
        sessionId: `ws_${body.target.kind}_123`,
        computerId: 'comp_factory_99',
        messageId: 'msg_brief_01',
      })),
      listWorkstreams: vi.fn(async () => ({ sessions: [], pagination: EMPTY_PAGINATION })),
      listHomeWorkstreams: vi.fn(async () => ({
        workstreams: [],
        pagination: EMPTY_PAGINATION,
      })),
      getMessages: vi.fn(async () => ({ messages: [], pagination: EMPTY_PAGINATION })),
    };

    const tool = createWorkstreamHandoffTool({ client: mockClient });
    const ctx = createMockToolContext();

    const envResult = await tool.execute(
      {
        action: 'create',
        title: 'Migrate billing webhooks to Vercel Queues',
        brief: 'Audit webhook handlers and verify zero duplicate deliveries.',
        target: { kind: 'environment', environmentId: 'env_prod_01' },
      },
      ctx,
    );

    expect(envResult).toEqual({
      action: 'create',
      sessionId: 'ws_environment_123',
      computerId: 'comp_factory_99',
      messageId: 'msg_brief_01',
      title: 'Migrate billing webhooks to Vercel Queues',
    });
    expect(mockClient.createWorkstream).toHaveBeenCalledWith({
      body: {
        target: { kind: 'environment', environmentId: 'env_prod_01' },
        title: 'Migrate billing webhooks to Vercel Queues',
        brief: 'Audit webhook handlers and verify zero duplicate deliveries.',
      },
    });

    const compResult = await tool.execute(
      {
        action: 'create',
        title: 'Investigate OAuth PKCE replay',
        brief: 'Reproduce race on existing dev computer.',
        target: { kind: 'computer', computerId: 'comp_dev_42' },
        orgId: 'org_acme',
      },
      ctx,
    );

    expect(compResult.action).toBe('create');
    if (compResult.action === 'create') {
      expect(compResult.sessionId).toBe('ws_computer_123');
    }
    expect(mockClient.createWorkstream).toHaveBeenLastCalledWith({
      body: {
        target: { kind: 'computer', computerId: 'comp_dev_42' },
        title: 'Investigate OAuth PKCE replay',
        brief: 'Reproduce race on existing dev computer.',
      },
      orgId: 'org_acme',
    });
  });

  it('lists workstreams, home inbox attention, and workstream transcript messages', async () => {
    const mockClient: FactoryWorkstreamApiClient = {
      createWorkstream: vi.fn(async () => ({
        sessionId: 'ws_1',
        computerId: 'comp_1',
        messageId: 'msg_1',
      })),
      listWorkstreams: vi.fn(async () => ({
        sessions: [
          {
            sessionId: 'ws_900',
            title: 'Fix preview deployment drift',
            status: 'running',
            messageCount: 12,
            createdAt: 1_735_200_000_000,
            updatedAt: 1_735_200_100_000,
          },
        ],
        pagination: { hasMore: true, nextCursor: 'cur_next_1' },
      })),
      listHomeWorkstreams: vi.fn(async () => ({
        workstreams: [
          {
            sessionId: 'ws_900',
            title: 'Fix preview deployment drift',
            status: 'running',
            access: 'owner',
            attention: { kind: 'permission', since: 1_735_200_050_000 },
            needsActionCount: 1,
            preview: {
              text: 'Approve git push origin fix/preview-drift',
              at: 1_735_200_090_000,
            },
            createdAt: 1_735_200_000_000,
            updatedAt: 1_735_200_100_000,
          },
        ],
        pagination: EMPTY_PAGINATION,
      })),
      getMessages: vi.fn(async () => ({
        messages: [
          {
            id: 'msg_01',
            role: 'assistant' as const,
            content: [
              {
                type: 'text' as const,
                text: 'Prepared patch and handed off approval to eve.',
              },
            ],
            createdAt: 1_735_200_060_000,
            updatedAt: 1_735_200_060_000,
          },
        ],
        pagination: EMPTY_PAGINATION,
      })),
    };

    const tool = createWorkstreamHandoffTool({ client: mockClient });
    const ctx = createMockToolContext();

    const listRes = await tool.execute({ action: 'list', limit: 10 }, ctx);
    expect(listRes.action).toBe('list');
    if (listRes.action === 'list') {
      expect(listRes.sessions).toHaveLength(1);
      expect(listRes.sessions[0]?.sessionId).toBe('ws_900');
      expect(listRes.pagination.nextCursor).toBe('cur_next_1');
    }

    const homeRes = await tool.execute({ action: 'home', limit: 5 }, ctx);
    expect(homeRes.action).toBe('home');
    if (homeRes.action === 'home') {
      expect(homeRes.workstreams[0]?.attention?.kind).toBe('permission');
      expect(homeRes.workstreams[0]?.needsActionCount).toBe(1);
      expect(homeRes.workstreams[0]?.preview?.text).toContain('git push');
    }

    const msgRes = await tool.execute(
      { action: 'messages', sessionId: 'ws_900', limit: 20 },
      ctx,
    );
    expect(msgRes.action).toBe('messages');
    if (msgRes.action === 'messages') {
      expect(msgRes.sessionId).toBe('ws_900');
      expect(msgRes.messages[0]?.id).toBe('msg_01');
    }
  });

  it('validates input schema and surfaces Factory API failures cleanly', async () => {
    const invalid = workstreamHandoffInputSchema.safeParse({
      action: 'create',
      title: '',
      brief: 'Missing target and empty title',
    });
    expect(invalid.success).toBe(false);

    const failingClient: FactoryWorkstreamApiClient = {
      createWorkstream: vi.fn(async () => {
        throw new Error('Factory API createWorkstream failed: 403 Forbidden');
      }),
      listWorkstreams: vi.fn(async () => ({ sessions: [], pagination: EMPTY_PAGINATION })),
      listHomeWorkstreams: vi.fn(async () => ({
        workstreams: [],
        pagination: EMPTY_PAGINATION,
      })),
      getMessages: vi.fn(async () => ({ messages: [], pagination: EMPTY_PAGINATION })),
    };

    const bridge = createFactoryWorkstreamBridge({ client: failingClient });
    await expect(
      bridge.startWorkstream({
        title: 'Blocked org workstream',
        brief: 'Test error propagation',
        target: { kind: 'environment', environmentId: 'env_blocked' },
      }),
    ).rejects.toThrow(/403 Forbidden/);
  });
});
