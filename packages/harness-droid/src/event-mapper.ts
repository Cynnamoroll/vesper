import {
  createEmptyHarnessV2Usage,
  type HarnessV2FinishReason,
  type HarnessV2Metadata,
  type HarnessV2StreamPart,
  type HarnessV2Usage,
} from '@ai-sdk/harness';
import type { JSONObject, SerializableValue } from '@ai-sdk/provider';
import type { TokenUsage } from '@factory/droid-sdk/node';
import {
  context as otelContext,
  SpanStatusCode,
  trace,
  type Context,
  type Span,
  type Tracer,
} from '@opentelemetry/api';
import type { DroidAutonomyLevel, DroidEventInput } from './types.js';

const HARNESS_ID = 'droid';

export interface DroidEventMapperOptions {
  readonly sessionId: string;
  readonly model?: string;
  readonly autonomy: DroidAutonomyLevel;
  readonly emitOtelSpans?: boolean;
  readonly tracer?: Tracer;
  readonly parentContext?: Context;
}

export interface DroidMappedEventResult {
  readonly parts: ReadonlyArray<HarnessV2StreamPart>;
  readonly usage?: HarnessV2Usage;
  readonly finishReason?: HarnessV2FinishReason;
  readonly error?: { readonly message: string };
}

interface ActiveToolRecord {
  readonly toolName: string;
  readonly input: Record<string, unknown>;
  readonly span?: Span;
}

/**
 * Translates Factory Droid SDK / JSON-RPC stream frames into `@ai-sdk/harness`
 * `HarnessV2StreamPart` events and emits OpenTelemetry child spans structured
 * for Vercel Agent Runs.
 */
export class DroidEventMapper {
  private readonly sessionId: string;
  private readonly model?: string;
  private readonly autonomy: DroidAutonomyLevel;
  private readonly emitOtelSpans: boolean;
  private readonly tracer: Tracer;
  private readonly turnSpan?: Span;
  private readonly turnContext?: Context;

  private readonly activeTextIds = new Set<string>();
  private readonly activeReasoningIds = new Set<string>();
  private readonly activeTools = new Map<string, ActiveToolRecord>();
  private usage: HarnessV2Usage = createEmptyHarnessV2Usage();
  private sequence = 0;
  private finished = false;
  private started = false;

  constructor(options: DroidEventMapperOptions) {
    this.sessionId = options.sessionId;
    this.model = options.model;
    this.autonomy = options.autonomy;
    this.emitOtelSpans = options.emitOtelSpans ?? true;
    this.tracer = options.tracer ?? trace.getTracer('@vesper/harness-droid');

    if (this.emitOtelSpans) {
      const baseCtx = options.parentContext ?? otelContext.active();
      this.turnSpan = this.tracer.startSpan(
        'vesper.droid.turn',
        {
          attributes: {
            'droid.session_id': this.sessionId,
            'droid.autonomy': this.autonomy,
            ...(this.model ? { 'droid.model': this.model } : {}),
          },
        },
        baseCtx,
      );
      this.turnContext = trace.setSpan(baseCtx, this.turnSpan);
    }
  }

  /**
   * Returns the OTel trace ID for the active turn span, or a deterministic
   * fallback identifier when OTel spans are disabled.
   */
  getTraceId(): string {
    return this.turnSpan?.spanContext().traceId ?? `vesper-${this.sessionId}`;
  }

  /**
   * Returns the latest aggregated `HarnessV2Usage` observed during this turn.
   */
  getUsage(): HarnessV2Usage {
    return this.usage;
  }

  /**
   * Emits the initial `stream-start` part once per turn.
   */
  emitStreamStart(): HarnessV2StreamPart | undefined {
    if (this.started) {
      return undefined;
    }
    this.started = true;
    return {
      type: 'stream-start',
      ...(this.model ? { modelId: this.model } : {}),
    };
  }

  /**
   * Records a human or policy approval decision on the active tool span (if open)
   * and on the parent turn span.
   */
  recordApprovalOutcome(toolCallId: string, outcome: string): void {
    const active = this.activeTools.get(toolCallId);
    active?.span?.setAttribute('vesper.approval.outcome', outcome);
    this.turnSpan?.setAttribute('vesper.approval.outcome', outcome);
  }

  /**
   * Maps one Factory Droid stream or JSON-RPC frame into zero or more
   * `HarnessV2StreamPart` objects while updating OpenTelemetry spans.
   */
  mapEvent(event: DroidEventInput): DroidMappedEventResult {
    const parts: HarnessV2StreamPart[] = [];
    const startPart = this.emitStreamStart();
    if (startPart) {
      parts.push(startPart);
    }

    const metadata = this.buildMetadata();

    switch (event.type) {
      case 'thinking': {
        const id = event.id ?? `reasoning-${++this.sequence}`;
        parts.push(
          { type: 'reasoning-start', id, harnessMetadata: metadata },
          { type: 'reasoning-delta', id, delta: event.text, harnessMetadata: metadata },
          { type: 'reasoning-end', id, harnessMetadata: metadata },
        );
        return { parts };
      }

      case 'thinking_text_delta': {
        const id = `${event.messageId}:thinking:${event.blockIndex}`;
        if (!this.activeReasoningIds.has(id)) {
          this.activeReasoningIds.add(id);
          parts.push({ type: 'reasoning-start', id, harnessMetadata: metadata });
        }
        parts.push({
          type: 'reasoning-delta',
          id,
          delta: event.text,
          harnessMetadata: metadata,
        });
        return { parts };
      }

      case 'thinking_text_complete': {
        const id = `${event.messageId}:thinking:${event.blockIndex}`;
        if (this.activeReasoningIds.delete(id)) {
          parts.push({ type: 'reasoning-end', id, harnessMetadata: metadata });
        }
        return { parts };
      }

      case 'assistant_text_delta': {
        const id = `${event.messageId}:text:${event.blockIndex}`;
        if (!this.activeTextIds.has(id)) {
          this.activeTextIds.add(id);
          parts.push({ type: 'text-start', id, harnessMetadata: metadata });
        }
        parts.push({
          type: 'text-delta',
          id,
          delta: event.text,
          harnessMetadata: metadata,
        });
        return { parts };
      }

      case 'assistant_text_complete': {
        const id = `${event.messageId}:text:${event.blockIndex}`;
        if (this.activeTextIds.delete(id)) {
          parts.push({ type: 'text-end', id, harnessMetadata: metadata });
        }
        return { parts };
      }

      case 'assistant': {
        // Close any open streaming deltas; if no streamed text was sent, emit the full block.
        this.flushOpenTextAndReasoning(parts, metadata);
        if (event.text.length > 0 && parts.filter((p) => p.type === 'text-end').length === 0) {
          const id = `text-${++this.sequence}`;
          parts.push(
            { type: 'text-start', id, harnessMetadata: metadata },
            { type: 'text-delta', id, delta: event.text, harnessMetadata: metadata },
            { type: 'text-end', id, harnessMetadata: metadata },
          );
        }
        return { parts };
      }

      case 'tool_call_delta': {
        const toolCallId = event.toolUse.id;
        const serialized = JSON.stringify(event.toolUse.input ?? {});
        parts.push({
          type: 'tool-input-delta',
          id: toolCallId,
          delta: serialized,
          harnessMetadata: metadata,
        });
        return { parts };
      }

      case 'tool_use': {
        this.emitToolInvocation(
          event.toolUseId,
          event.toolName,
          event.toolInput,
          parts,
          metadata,
        );
        return { parts };
      }

      case 'tool_call': {
        this.emitToolInvocation(
          event.toolUseId,
          event.name,
          event.input,
          parts,
          metadata,
        );
        return { parts };
      }

      case 'tool_result': {
        const active = this.activeTools.get(event.toolUseId);
        this.activeTools.delete(event.toolUseId);

        if (active?.span) {
          active.span.setAttribute('droid.tool.is_error', event.isError);
          if (event.isError) {
            active.span.setStatus({
              code: SpanStatusCode.ERROR,
              message:
                typeof event.content === 'string'
                  ? event.content
                  : JSON.stringify(event.content),
            });
          } else {
            active.span.setStatus({ code: SpanStatusCode.OK });
          }
          active.span.end();
        }

        const fileChange = deriveFileChangePart(
          event.toolName,
          active?.input,
          event.isError,
          metadata,
        );
        if (fileChange) {
          parts.push(fileChange);
        }

        parts.push({
          type: 'raw',
          rawValue: {
            kind: 'tool_result',
            toolCallId: event.toolUseId,
            toolName: event.toolName,
            isError: event.isError,
            content: toSerializableValue(event.content),
          },
        });
        return { parts };
      }

      case 'token_usage_update': {
        this.applyTokenUsage(event);
        return { parts, usage: this.usage };
      }

      case 'permission_resolved': {
        for (const toolUseId of event.toolUseIds) {
          this.recordApprovalOutcome(toolUseId, String(event.selectedOption));
        }
        parts.push({
          type: 'raw',
          rawValue: {
            kind: 'permission_resolved',
            requestId: event.requestId,
            toolUseIds: event.toolUseIds,
            selectedOption: String(event.selectedOption),
          },
        });
        return { parts };
      }

      case 'error': {
        this.turnSpan?.recordException(new Error(event.message));
        this.turnSpan?.setStatus({
          code: SpanStatusCode.ERROR,
          message: event.message,
        });
        return {
          parts,
          finishReason: { unified: 'error', raw: event.errorType },
          error: { message: event.message },
        };
      }

      case 'completion': {
        this.flushOpenTextAndReasoning(parts, metadata);
        if (event.tokenUsage) {
          this.applyTokenUsage(event.tokenUsage);
        }
        return {
          parts,
          usage: this.usage,
          finishReason: {
            unified: mapStopReason(event.stopReason),
            raw: event.stopReason ?? 'completed',
          },
        };
      }

      case 'result': {
        this.flushOpenTextAndReasoning(parts, metadata);
        if (event.tokenUsage) {
          this.applyTokenUsage(event.tokenUsage);
        }

        if (event.subtype === 'success') {
          return {
            parts,
            usage: this.usage,
            finishReason: { unified: 'stop', raw: event.subtype },
          };
        }

        if (event.subtype === 'interrupted') {
          return {
            parts,
            usage: this.usage,
            finishReason: { unified: 'interrupted', raw: event.subtype },
          };
        }

        const errMessage = event.error?.message ?? 'Droid turn failed';
        this.turnSpan?.recordException(new Error(errMessage));
        this.turnSpan?.setStatus({ code: SpanStatusCode.ERROR, message: errMessage });
        return {
          parts,
          usage: this.usage,
          finishReason: { unified: 'error', raw: event.subtype },
          error: { message: errMessage },
        };
      }

      default:
        return { parts };
    }
  }

  /**
   * Ends any open tool spans and finalizes the parent `vesper.droid.turn` span.
   */
  finish(outcome?: { readonly error?: Error; readonly statusMessage?: string }): void {
    if (this.finished) {
      return;
    }
    this.finished = true;

    for (const [, tool] of this.activeTools) {
      if (tool.span) {
        if (outcome?.error) {
          tool.span.recordException(outcome.error);
          tool.span.setStatus({
            code: SpanStatusCode.ERROR,
            message: outcome.statusMessage ?? outcome.error.message,
          });
        }
        tool.span.end();
      }
    }
    this.activeTools.clear();

    if (this.turnSpan) {
      if (outcome?.error) {
        this.turnSpan.recordException(outcome.error);
        this.turnSpan.setStatus({
          code: SpanStatusCode.ERROR,
          message: outcome.statusMessage ?? outcome.error.message,
        });
      } else {
        this.turnSpan.setStatus({ code: SpanStatusCode.OK });
      }
      this.turnSpan.end();
    }
  }

  private emitToolInvocation(
    toolCallId: string,
    toolName: string,
    rawInput: Record<string, unknown>,
    parts: HarnessV2StreamPart[],
    metadata: HarnessV2Metadata,
  ): void {
    this.flushOpenTextAndReasoning(parts, metadata);

    const serializedInput = JSON.stringify(rawInput ?? {});
    parts.push(
      {
        type: 'tool-input-start',
        id: toolCallId,
        toolName,
        harnessExecuted: true,
        harnessMetadata: metadata,
      },
      {
        type: 'tool-input-delta',
        id: toolCallId,
        delta: serializedInput,
        harnessMetadata: metadata,
      },
      {
        type: 'tool-input-end',
        id: toolCallId,
        harnessMetadata: metadata,
      },
      {
        type: 'tool-call',
        toolCallId,
        toolName,
        input: serializedInput,
        harnessExecuted: true,
        harnessMetadata: metadata,
      },
    );

    let toolSpan: Span | undefined;
    if (this.emitOtelSpans) {
      const parentCtx = this.turnContext ?? otelContext.active();
      toolSpan = this.tracer.startSpan(
        `vesper.droid.tool.${toolName}`,
        {
          attributes: {
            'droid.session_id': this.sessionId,
            'droid.tool.name': toolName,
            'droid.tool.call_id': toolCallId,
            'droid.autonomy': this.autonomy,
            ...(this.model ? { 'droid.model': this.model } : {}),
          },
        },
        parentCtx,
      );
    }

    this.activeTools.set(toolCallId, {
      toolName,
      input: rawInput ?? {},
      span: toolSpan,
    });
  }

  private flushOpenTextAndReasoning(
    parts: HarnessV2StreamPart[],
    metadata: HarnessV2Metadata,
  ): void {
    for (const id of this.activeReasoningIds) {
      parts.push({ type: 'reasoning-end', id, harnessMetadata: metadata });
    }
    this.activeReasoningIds.clear();

    for (const id of this.activeTextIds) {
      parts.push({ type: 'text-end', id, harnessMetadata: metadata });
    }
    this.activeTextIds.clear();
  }

  private applyTokenUsage(usage: TokenUsage): void {
    const inputTotal =
      usage.inputTokens + usage.cacheReadTokens + usage.cacheCreationTokens;
    const outputTotal = usage.outputTokens + usage.thinkingTokens;

    this.usage = {
      inputTokens: {
        total: inputTotal,
        noCache: usage.inputTokens,
        cacheRead: usage.cacheReadTokens,
        cacheWrite: usage.cacheCreationTokens,
      },
      outputTokens: {
        total: outputTotal,
        text: usage.outputTokens,
        reasoning: usage.thinkingTokens,
      },
      raw: {
        inputTokens: usage.inputTokens,
        outputTokens: usage.outputTokens,
        cacheCreationTokens: usage.cacheCreationTokens,
        cacheReadTokens: usage.cacheReadTokens,
        thinkingTokens: usage.thinkingTokens,
        ...(usage.factoryCredits !== undefined
          ? { factoryCredits: usage.factoryCredits }
          : {}),
      },
    };

    if (this.turnSpan) {
      this.turnSpan.setAttribute('gen_ai.usage.input_tokens', inputTotal);
      this.turnSpan.setAttribute('gen_ai.usage.output_tokens', outputTotal);
    }
  }

  private buildMetadata(): HarnessV2Metadata {
    const droidMeta: JSONObject = {
      sessionId: this.sessionId,
      autonomy: this.autonomy,
      traceId: this.getTraceId(),
      ...(this.model ? { model: this.model } : {}),
    };
    return { [HARNESS_ID]: droidMeta };
  }
}

export function createDroidEventMapper(
  options: DroidEventMapperOptions,
): DroidEventMapper {
  return new DroidEventMapper(options);
}

function deriveFileChangePart(
  toolName: string,
  input: Record<string, unknown> | undefined,
  isError: boolean,
  harnessMetadata: HarnessV2Metadata,
): HarnessV2StreamPart | undefined {
  if (isError || !input) {
    return undefined;
  }
  const rawPath =
    typeof input.file_path === 'string'
      ? input.file_path
      : typeof input.path === 'string'
        ? input.path
        : undefined;
  if (!rawPath) {
    return undefined;
  }

  const normalized = toolName.toLowerCase();
  if (normalized === 'create' || normalized === 'write') {
    return { type: 'file-change', event: 'create', path: rawPath, harnessMetadata };
  }
  if (normalized === 'edit' || normalized === 'applypatch' || normalized === 'apply_patch') {
    return { type: 'file-change', event: 'modify', path: rawPath, harnessMetadata };
  }
  if (normalized === 'delete' || normalized === 'remove') {
    return { type: 'file-change', event: 'delete', path: rawPath, harnessMetadata };
  }
  return undefined;
}

function mapStopReason(stopReason: string | undefined): HarnessV2FinishReason['unified'] {
  switch (stopReason) {
    case 'completed':
    case 'stop':
    case undefined:
      return 'stop';
    case 'cancelled':
      return 'cancelled';
    case 'interrupted':
      return 'interrupted';
    case 'length':
    case 'max_tokens':
      return 'length';
    case 'error':
      return 'error';
    default:
      return 'other';
  }
}

function toSerializableValue(value: unknown): SerializableValue {
  if (
    value === null ||
    typeof value === 'string' ||
    typeof value === 'number' ||
    typeof value === 'boolean'
  ) {
    return value;
  }
  if (Array.isArray(value)) {
    return value.map((item) => toSerializableValue(item));
  }
  if (typeof value === 'object') {
    const out: Record<string, SerializableValue> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (v !== undefined) {
        out[k] = toSerializableValue(v);
      }
    }
    return out;
  }
  return String(value);
}
