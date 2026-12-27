import { describe, expect, it } from 'vitest';
import {
  CasConflictError,
  CasMaxRetriesError,
  createSdkFactorySessionClient,
  ExternalAttributionError,
  ExternalWriterOptInError,
  formatEveStatusEnvelope,
  postEveRunStatus,
  updateExternalBoardWithCas,
  type CasBoardAdapter,
  type FactoryPostMessageRequest,
} from '../src/index.js';

describe('@vesper/swarm-status-bridge', () => {
  it('formats and posts status updates with explicit external=eve attribution and trace correlation', async () => {
    const sent: FactoryPostMessageRequest[] = [];

    const result = await postEveRunStatus(
      {
        sessionId: 'factory_sess_100',
        runId: 'eve_run_abc123',
        traceId: '4bf92f3577b34da6a3ce929d0e0e4736',
        status: 'paused',
        summary: 'Paused awaiting approval to push branch feat/fix-auth.',
        branch: 'feat/fix-auth',
        commitSha: 'abcdef1234567890',
        threadUrl: 'https://slack.example.com/archives/C123/p999',
        traceUrl: 'https://vercel.com/team/agent-runs/4bf92f3577b34da6a3ce929d0e0e4736',
        pendingApproval: {
          correlationId: 'appr_1234',
          toolName: 'Execute',
          reason: 'git push requires maintainer sign-off',
        },
      },
      {
        client: {
          async postMessage(req) {
            sent.push(req);
            return { messageId: 'msg_01', status: 'idle' };
          },
        },
      },
    );

    expect(result.messageId).toBe('msg_01');
    expect(result.attribution).toEqual({
      external: 'eve',
      runId: 'eve_run_abc123',
      traceId: '4bf92f3577b34da6a3ce929d0e0e4736',
      status: 'paused',
    });

    expect(sent).toHaveLength(1);
    const req = sent[0]!;
    expect(req.sessionId).toBe('factory_sess_100');
    expect(req.idempotencyKey).toMatch(/^vesper_eve_[a-f0-9]{32}$/);
    expect(req.text).toContain(
      '[external=eve runId=eve_run_abc123 trace=4bf92f3577b34da6a3ce929d0e0e4736 status=paused]',
    );
    expect(req.text).toContain('traceUrl: https://vercel.com/team/agent-runs/4bf92f3577b34da6a3ce929d0e0e4736');
    expect(req.text).toContain('approval_pending: tool=Execute correlation=appr_1234');
  });

  it('wraps @factory/droid-sdk/api postMessage without setting sender or impersonating Droid sessions', async () => {
    const capturedRequests: Array<{
      url: string;
      headers: Record<string, string>;
      body: Record<string, unknown>;
    }> = [];

    const mockFetch: typeof fetch = async (input, init) => {
      const req = input instanceof Request ? input : new Request(input, init);
      const rawBody = await req.text();
      const headersObj: Record<string, string> = {};
      req.headers.forEach((v, k) => {
        headersObj[k.toLowerCase()] = v;
      });
      capturedRequests.push({
        url: req.url,
        headers: headersObj,
        body: JSON.parse(rawBody) as Record<string, unknown>,
      });
      return new Response(
        JSON.stringify({ messageId: 'msg_sdk_01', status: 'running' }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    };

    const sdkClient = createSdkFactorySessionClient({
      apiKey: 'fk-test-token',
      baseUrl: 'https://api.factory.test',
      fetch: mockFetch,
    });

    const result = await postEveRunStatus(
      {
        sessionId: 'sess_sdk_42',
        runId: 'eve_run_777',
        traceId: 'trace_777',
        status: 'completed',
        summary: 'Tests passed and PR opened.',
        prUrl: 'https://github.com/org/repo/pull/12',
      },
      { client: sdkClient },
    );

    expect(result.messageId).toBe('msg_sdk_01');
    expect(capturedRequests).toHaveLength(1);
    const httpCall = capturedRequests[0]!;
    expect(httpCall.url).toBe(
      'https://api.factory.test/api/v0/sessions/sess_sdk_42/messages',
    );
    expect(httpCall.headers.authorization).toBe('Bearer fk-test-token');
    expect(httpCall.headers['idempotency-key']).toBe(result.idempotencyKey);
    expect(httpCall.body.sender).toBeUndefined();
    expect(httpCall.body.assemblySessionId).toBeUndefined();
    expect(String(httpCall.body.text)).toContain(
      '[external=eve runId=eve_run_777 trace=trace_777 status=completed]',
    );
  });

  it('rejects any attempt to impersonate a Droid assemblySessionId or internal Factory sender', async () => {
    const impersonatedAssembly = {
      sessionId: 'factory_sess_1',
      runId: 'eve_run_1',
      traceId: 'trace_1',
      status: 'completed',
      summary: 'Done',
      assemblySessionId: 'asm_spoofed_123',
    };

    await expect(
      postEveRunStatus(impersonatedAssembly as never),
    ).rejects.toThrow(ExternalAttributionError);

    expect(() =>
      formatEveStatusEnvelope(impersonatedAssembly as never),
    ).toThrow(/assemblySessionId impersonation is forbidden/i);

    const impersonatedSender = {
      sessionId: 'factory_sess_1',
      runId: 'eve_run_1',
      traceId: 'trace_1',
      status: 'completed',
      summary: 'Done',
      sender: { kind: 'orchestrator', sessionId: 'orch_spoofed' },
    };

    await expect(
      postEveRunStatus(impersonatedSender as never),
    ).rejects.toThrow(/sender identity is forbidden/i);
  });

  it('enforces explicit opt-in and retries safely on expectedVersion conflicts in updateExternalBoardWithCas', async () => {
    let version = 1;
    let items: string[] = ['initial'];
    let conflictBudget = 2;
    const seenAttributions: Array<{
      external: 'eve';
      runId: string;
      traceId: string;
    }> = [];

    const adapter: CasBoardAdapter<{ items: string[] }> = {
      async read() {
        return { version, state: { items: [...items] } };
      },
      async write({ expectedVersion, nextState, attribution }) {
        seenAttributions.push(attribution);
        if (conflictBudget > 0) {
          conflictBudget -= 1;
          version += 1;
          items = [...items, `concurrent_v${version}`];
          throw new CasConflictError(expectedVersion, version);
        }
        if (expectedVersion !== version) {
          return {
            ok: false,
            conflict: true,
            version,
            state: { items: [...items] },
          };
        }
        version += 1;
        items = [...nextState.items];
        return { ok: true, version, state: { items: [...items] } };
      },
    };

    // Must fail when opt-in flag is false.
    await expect(
      updateExternalBoardWithCas({
        allowExternalWriters: false,
        adapter,
        runId: 'eve_run_cas_1',
        traceId: 'trace_cas_1',
        updater: (s) => ({ items: [...s.items, 'eve_done'] }),
      }),
    ).rejects.toThrow(ExternalWriterOptInError);

    // Succeeds after 2 simulated concurrent conflicts (3rd attempt writes cleanly).
    const retriesSeen: number[] = [];
    const updated = await updateExternalBoardWithCas({
      allowExternalWriters: true,
      adapter,
      runId: 'eve_run_cas_1',
      traceId: 'trace_cas_1',
      updater: (s) => ({ items: [...s.items, 'eve_done'] }),
      maxRetries: 5,
      onRetryDelay: async (attempt) => {
        retriesSeen.push(attempt);
      },
    });

    expect(updated.attempts).toBe(3);
    expect(updated.version).toBe(4);
    expect(updated.state.items).toEqual([
      'initial',
      'concurrent_v2',
      'concurrent_v3',
      'eve_done',
    ]);
    expect(retriesSeen).toEqual([1, 2]);
    expect(seenAttributions.every((a) => a.external === 'eve')).toBe(true);

    // Fails with CasMaxRetriesError when conflicts exceed maxRetries.
    const alwaysConflictingAdapter: CasBoardAdapter<number> = {
      async read() {
        return { version: 1, state: 0 };
      },
      async write() {
        return { ok: false, conflict: true, version: 2, state: 0 };
      },
    };

    await expect(
      updateExternalBoardWithCas({
        allowExternalWriters: true,
        adapter: alwaysConflictingAdapter,
        runId: 'eve_run_cas_2',
        traceId: 'trace_cas_2',
        updater: (n) => n + 1,
        maxRetries: 3,
      }),
    ).rejects.toThrow(CasMaxRetriesError);
  });
});
