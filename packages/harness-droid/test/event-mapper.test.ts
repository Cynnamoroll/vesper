import { DroidErrorType, ToolConfirmationOutcome } from '@factory/droid-sdk/node';
import { SpanStatusCode } from '@opentelemetry/api';
import {
  InMemorySpanExporter,
  SimpleSpanProcessor,
  TracerProvider,
} from '@opentelemetry/sdk-trace';
import { describe, expect, it } from 'vitest';
import { createDroidEventMapper, type DroidEventInput } from '../src/index.js';

describe('DroidEventMapper + OpenTelemetry spans', () => {
  it('maps Droid stream frames to HarnessV2 parts and emits parent-child OTel spans', async () => {
    const exporter = new InMemorySpanExporter();
    const provider = new TracerProvider({
      spanProcessors: [new SimpleSpanProcessor({ exporter })],
    });
    const tracer = provider.getTracer('vesper-test-tracer');

    const mapper = createDroidEventMapper({
      sessionId: 'sess-otel-1',
      model: 'claude-sonnet-4-5',
      autonomy: 'medium',
      emitOtelSpans: true,
      tracer,
    });

    const frames: DroidEventInput[] = [
      { type: 'thinking', id: 'r1', text: 'Inspecting workspace files' },
      {
        type: 'assistant_text_delta',
        messageId: 'msg-1',
        blockIndex: 0,
        text: 'Applying ',
      },
      {
        type: 'assistant_text_delta',
        messageId: 'msg-1',
        blockIndex: 0,
        text: 'edit now.',
      },
      {
        type: 'assistant_text_complete',
        messageId: 'msg-1',
        blockIndex: 0,
      },
      {
        type: 'tool_use',
        toolUseId: 'call-edit-1',
        toolName: 'Edit',
        toolInput: { file_path: 'src/index.ts', old_str: 'a', new_str: 'b' },
      },
      {
        type: 'permission_resolved',
        requestId: 'req-1',
        toolUseIds: ['call-edit-1'],
        selectedOption: ToolConfirmationOutcome.ProceedOnce,
      },
      {
        type: 'tool_result',
        toolUseId: 'call-edit-1',
        toolName: 'Edit',
        content: 'Updated src/index.ts',
        isError: false,
      },
      {
        type: 'tool_call',
        toolUseId: 'call-exec-2',
        name: 'Execute',
        input: { command: 'npm test' },
      },
      {
        type: 'tool_result',
        toolUseId: 'call-exec-2',
        toolName: 'Execute',
        content: 'All tests passed',
        isError: false,
      },
      {
        type: 'token_usage_update',
        inputTokens: 1000,
        outputTokens: 350,
        cacheCreationTokens: 200,
        cacheReadTokens: 500,
        thinkingTokens: 50,
      },
      {
        type: 'completion',
        stopReason: 'completed',
      },
    ];

    const collectedParts = frames.flatMap((frame) => mapper.mapEvent(frame).parts);
    mapper.finish();

    // Assert HarnessV2 stream parts
    expect(collectedParts[0]).toEqual({
      type: 'stream-start',
      modelId: 'claude-sonnet-4-5',
    });
    expect(
      collectedParts.some(
        (p) => p.type === 'reasoning-delta' && p.delta === 'Inspecting workspace files',
      ),
    ).toBe(true);
    expect(
      collectedParts
        .filter((p) => p.type === 'text-delta')
        .map((p) => p.delta)
        .join(''),
    ).toBe('Applying edit now.');
    expect(
      collectedParts.some(
        (p) => p.type === 'tool-call' && p.toolName === 'Edit' && p.toolCallId === 'call-edit-1',
      ),
    ).toBe(true);
    expect(
      collectedParts.some(
        (p) => p.type === 'file-change' && p.event === 'modify' && p.path === 'src/index.ts',
      ),
    ).toBe(true);
    expect(
      collectedParts.some(
        (p) => p.type === 'tool-call' && p.toolName === 'Execute' && p.toolCallId === 'call-exec-2',
      ),
    ).toBe(true);

    // Assert aggregated token usage
    const usage = mapper.getUsage();
    expect(usage.inputTokens.total).toBe(1700);
    expect(usage.inputTokens.noCache).toBe(1000);
    expect(usage.inputTokens.cacheRead).toBe(500);
    expect(usage.inputTokens.cacheWrite).toBe(200);
    expect(usage.outputTokens.total).toBe(400);
    expect(usage.outputTokens.text).toBe(350);
    expect(usage.outputTokens.reasoning).toBe(50);

    // Assert real OTel parent-child spans
    const spans = exporter.getFinishedSpans();
    expect(spans).toHaveLength(3);

    const turnSpan = spans.find((s) => s.name === 'vesper.droid.turn');
    const editSpan = spans.find((s) => s.name === 'vesper.droid.tool.Edit');
    const execSpan = spans.find((s) => s.name === 'vesper.droid.tool.Execute');

    expect(turnSpan).toBeDefined();
    expect(editSpan).toBeDefined();
    expect(execSpan).toBeDefined();

    // Parent-child relationship
    expect(editSpan!.parentSpanContext?.spanId).toBe(turnSpan!.spanContext().spanId);
    expect(execSpan!.parentSpanContext?.spanId).toBe(turnSpan!.spanContext().spanId);
    expect(editSpan!.spanContext().traceId).toBe(turnSpan!.spanContext().traceId);
    expect(execSpan!.spanContext().traceId).toBe(turnSpan!.spanContext().traceId);

    // Required Vercel Agent Runs attributes
    expect(turnSpan!.attributes['droid.session_id']).toBe('sess-otel-1');
    expect(turnSpan!.attributes['droid.model']).toBe('claude-sonnet-4-5');
    expect(turnSpan!.attributes['droid.autonomy']).toBe('medium');
    expect(turnSpan!.attributes['gen_ai.usage.input_tokens']).toBe(1700);
    expect(turnSpan!.attributes['gen_ai.usage.output_tokens']).toBe(400);
    expect(turnSpan!.attributes['vesper.approval.outcome']).toBe('proceed_once');
    expect(editSpan!.attributes['vesper.approval.outcome']).toBe('proceed_once');
    expect(turnSpan!.status.code).toBe(SpanStatusCode.OK);

    await provider.shutdown();
  });

  it('records error frames and failed tool results on OTel spans', async () => {
    const exporter = new InMemorySpanExporter();
    const provider = new TracerProvider({
      spanProcessors: [new SimpleSpanProcessor({ exporter })],
    });
    const tracer = provider.getTracer('vesper-test-error');

    const mapper = createDroidEventMapper({
      sessionId: 'sess-err-1',
      autonomy: 'low',
      emitOtelSpans: true,
      tracer,
    });

    mapper.mapEvent({
      type: 'tool_use',
      toolUseId: 'call-fail',
      toolName: 'Execute',
      toolInput: { command: 'exit 1' },
    });
    mapper.mapEvent({
      type: 'tool_result',
      toolUseId: 'call-fail',
      toolName: 'Execute',
      content: 'Command failed with code 1',
      isError: true,
    });
    const errorRes = mapper.mapEvent({
      type: 'error',
      message: 'Rate limit exceeded',
      errorType: DroidErrorType.SESSION_ERROR,
      timestamp: new Date().toISOString(),
    });
    mapper.finish({ error: new Error('Rate limit exceeded') });

    expect(errorRes.finishReason).toEqual({ unified: 'error', raw: 'SessionError' });
    expect(errorRes.error?.message).toBe('Rate limit exceeded');

    const spans = exporter.getFinishedSpans();
    const toolSpan = spans.find((s) => s.name === 'vesper.droid.tool.Execute');
    const turnSpan = spans.find((s) => s.name === 'vesper.droid.turn');
    expect(toolSpan?.status.code).toBe(SpanStatusCode.ERROR);
    expect(turnSpan?.status.code).toBe(SpanStatusCode.ERROR);
    expect(turnSpan?.events.some((e) => e.name === 'exception')).toBe(true);

    await provider.shutdown();
  });
});
