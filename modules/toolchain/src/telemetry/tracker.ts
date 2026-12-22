import crypto from 'node:crypto';
import type {
  ActivityEvent,
  AgentCaller,
  TelemetrySnapshot,
} from '@quiai/loom-protocol';

const MAX_EVENTS = 150;

export interface RecordCallInput {
  caller?: AgentCaller;
  tool: string;
  files?: string[];
  durationMs: number;
  errorCount?: number;
  warningCount?: number;
  pluginId?: string;
  gate?: ActivityEvent['gate'];
  sourceMode?: ActivityEvent['sourceMode'];
  blocked?: boolean;
  failed?: boolean;
  note?: string;
}

/**
 * AI 托管可观测性追踪器：
 * 记录 Codex / Antigravity / Hook CLI 的每一次工具调用（时间、文件、耗时、结果）
 */
export class TelemetryTracker {
  private events: ActivityEvent[] = [];
  private totalCalls = 0;
  private totalLatencyMs = 0;
  private byCaller = new Map<string, number>();

  public record(input: RecordCallInput): ActivityEvent {
    const caller: AgentCaller = input.caller ?? 'unknown';
    const now = new Date().toISOString();

    this.totalCalls += 1;
    this.totalLatencyMs += Math.max(0, input.durationMs);
    this.byCaller.set(caller, (this.byCaller.get(caller) ?? 0) + 1);

    const { errorCount = 0, warningCount = 0 } = input;
    const event: ActivityEvent = {
      id: crypto.randomUUID(),
      timestamp: now,
      caller,
      tool: input.tool,
      files: input.files ?? [],
      durationMs: Math.max(0, Math.round(input.durationMs)),
      errorCount,
      warningCount,
      pluginId: input.pluginId,
      gate: input.gate,
      sourceMode: input.sourceMode,
      status: input.blocked ? 'blocked' : input.failed || errorCount > 0 ? 'errors' : 'ok',
      note: input.note,
    };

    this.events.unshift(event);
    if (this.events.length > MAX_EVENTS) {
      this.events.length = MAX_EVENTS;
    }

    return event;
  }

  public getSnapshot(): TelemetrySnapshot {
    const byCallerObj: Record<string, number> = {};
    for (const [k, v] of this.byCaller.entries()) {
      byCallerObj[k] = v;
    }

    return {
      totalCalls: this.totalCalls,
      avgLatencyMs: this.totalCalls > 0 ? Math.round(this.totalLatencyMs / this.totalCalls) : 0,
      byCaller: byCallerObj,
      recentEvents: this.events.slice(0, 40),
    };
  }
}
