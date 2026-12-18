import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { Activity, ArrowRight, Clock, Cpu, RefreshCw, Sparkles } from 'lucide-react';
import { monitorBridge, type TelemetryEventItem, type TelemetrySnapshot } from '@/bridge/monitor';
import { CallerLogo } from '@/components/CallerLogo';
import { Badge, Button, Card, StateBanner } from '@/components/ui/primitives';
import {
  callerDisplayName,
  callerDotClass,
  formatEventTime,
  formatTokens,
  toolDisplayName,
} from '@/lib/telemetryDisplay';
import { useAppStore } from '@/stores/useAppStore';

const PAGE_SIZE = 12;

export function PluginUsagePanel({ compact = false }: { compact?: boolean }) {
  const { projectRoot } = useAppStore();
  const [snapshot, setSnapshot] = useState<TelemetrySnapshot | null>(null);
  const [historyEvents, setHistoryEvents] = useState<TelemetryEventItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  // Filters
  const [callerFilter, setCallerFilter] = useState('all');
  const [toolFilter, setToolFilter] = useState('all');
  const [timeFilter, setTimeFilter] = useState<'all' | 'hour' | 'today' | 'week'>('all');
  const [page, setPage] = useState(1);

  const load = useCallback(async () => {
    if (!projectRoot) {
      setSnapshot(null);
      setHistoryEvents([]);
      return;
    }
    setLoading(true);
    setError('');
    try {
      const [live, hist] = await Promise.allSettled([
        monitorBridge.queryTelemetry(projectRoot),
        monitorBridge.dbQueryTelemetryHistory(projectRoot, 500),
      ]);
      if (live.status === 'fulfilled') setSnapshot(live.value);
      if (hist.status === 'fulfilled') setHistoryEvents(hist.value);
      if (live.status === 'rejected' && hist.status === 'rejected') {
        setError(live.reason instanceof Error ? live.reason.message : String(live.reason));
      }
    } finally {
      setLoading(false);
    }
  }, [projectRoot]);

  useEffect(() => {
    void load();
  }, [load]);

  // Merge live + persisted SQLite events, newest first, deduplicated by id
  const mergedEvents = useMemo(() => {
    const byId = new Map<string, TelemetryEventItem>();
    for (const e of historyEvents) if (e?.id) byId.set(e.id, e);
    for (const e of snapshot?.events ?? []) if (e?.id) byId.set(e.id, e);
    const list = Array.from(byId.values());
    list.sort((a, b) => (Date.parse(b.timestamp) || 0) - (Date.parse(a.timestamp) || 0));
    return list;
  }, [historyEvents, snapshot]);

  // Compute caller distribution (prefer daemon snapshot.byCaller, fallback to mergedEvents)
  const callerBreakdown = useMemo(() => {
    const counts = new Map<string, number>();
    if (mergedEvents.length > 0) {
      for (const e of mergedEvents) {
        const key = e.caller || 'unknown';
        counts.set(key, (counts.get(key) ?? 0) + 1);
      }
    } else if (snapshot?.byCaller) {
      for (const [k, v] of Object.entries(snapshot.byCaller)) {
        if (v > 0) counts.set(k, v);
      }
    }
    const entries = Array.from(counts.entries()).sort((a, b) => b[1] - a[1]);
    const total = entries.reduce((sum, [, c]) => sum + c, 0);
    return { entries, total };
  }, [mergedEvents, snapshot]);

  const toolOptions = useMemo(() => {
    const set = new Set<string>();
    for (const e of mergedEvents) if (e.tool) set.add(e.tool);
    return Array.from(set).sort((a, b) => toolDisplayName(a).localeCompare(toolDisplayName(b), 'zh-CN'));
  }, [mergedEvents]);

  const filteredEvents = useMemo(() => {
    const now = Date.now();
    const dayStart = new Date();
    dayStart.setHours(0, 0, 0, 0);
    return mergedEvents.filter((e) => {
      if (callerFilter !== 'all' && (e.caller || 'unknown') !== callerFilter) return false;
      if (toolFilter !== 'all' && e.tool !== toolFilter) return false;
      if (timeFilter !== 'all') {
        const ts = Date.parse(e.timestamp) || 0;
        if (timeFilter === 'hour' && now - ts > 3_600_000) return false;
        if (timeFilter === 'today' && ts < dayStart.getTime()) return false;
        if (timeFilter === 'week' && now - ts > 7 * 86_400_000) return false;
      }
      return true;
    });
  }, [callerFilter, mergedEvents, timeFilter, toolFilter]);

  useEffect(() => {
    setPage(1);
  }, [callerFilter, toolFilter, timeFilter]);

  const totalCalls = Math.max(snapshot?.totalCalls ?? 0, callerBreakdown.total, mergedEvents.length);
  const avgLatency =
    snapshot?.avgLatencyMs ||
    (mergedEvents.length > 0
      ? Math.round(
          mergedEvents.reduce((acc, e) => acc + (e.durationMs ?? 0), 0) / mergedEvents.length,
        )
      : 0);
  const historyTokensSaved = mergedEvents.reduce(
    (acc, e) => acc + (Number(e.estimatedTokensSaved) || 0),
    0,
  );
  const tokensSaved = Math.max(
    Number(snapshot?.totalTokensSaved) || 0,
    Number(snapshot?.estimatedTokensSaved) || 0,
    historyTokensSaved,
  );

  const visibleRows = compact
    ? filteredEvents.slice(0, 8)
    : filteredEvents.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);
  const totalPages = Math.max(1, Math.ceil(filteredEvents.length / PAGE_SIZE));

  if (!projectRoot) return null;

  return (
    <div className="space-y-3">
      {/* Top KPI & Caller Source Distribution */}
      <Card className="space-y-3 p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Activity className="h-4 w-4 text-[var(--fg-muted)]" />
            <h2 className="text-sm font-semibold">插件使用记录与使用来源</h2>
            <Badge tone="neutral">{mergedEvents.length} 条记录</Badge>
          </div>
          <div className="flex items-center gap-2">
            {compact && (
              <Link
                to="/monitor"
                className="inline-flex items-center gap-1 text-xs text-[var(--fg-muted)] hover:text-[var(--fg)]"
              >
                全部记录与监控 <ArrowRight className="h-3 w-3" />
              </Link>
            )}
            <Button variant="outline" size="sm" disabled={loading} onClick={() => void load()}>
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
              刷新
            </Button>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <div className="relative overflow-hidden rounded-xl border border-[var(--border)] bg-[var(--surface)] p-3.5">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-medium text-[var(--fg-muted)]">累计 Agent 调用</span>
              <span className="flex h-6 w-6 items-center justify-center rounded-md bg-sky-500/12 text-sky-500">
                <Cpu className="h-3.5 w-3.5" />
              </span>
            </div>
            <div className="mt-2 text-2xl font-semibold tracking-tight tabular-nums">
              {totalCalls.toLocaleString()} <span className="text-xs font-normal text-[var(--fg-muted)]">次</span>
            </div>
          </div>
          <div className="relative overflow-hidden rounded-xl border border-[var(--border)] bg-[var(--surface)] p-3.5">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-medium text-[var(--fg-muted)]">平均响应延迟</span>
              <span className="flex h-6 w-6 items-center justify-center rounded-md bg-amber-500/12 text-amber-500">
                <Clock className="h-3.5 w-3.5" />
              </span>
            </div>
            <div className="mt-2 text-2xl font-semibold tracking-tight tabular-nums">
              {avgLatency.toLocaleString()} <span className="text-xs font-normal text-[var(--fg-muted)]">ms</span>
            </div>
          </div>
          <div className="relative overflow-hidden rounded-xl border border-[var(--neon-border)] bg-[var(--neon-soft)] p-3.5">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-medium text-[var(--ok-fg)]">累计节省上下文</span>
              <span className="flex h-6 w-6 items-center justify-center rounded-md bg-[var(--ok-bg)] text-[var(--neon)]">
                <Sparkles className="h-3.5 w-3.5" />
              </span>
            </div>
            <div className="mt-2 text-2xl font-semibold tracking-tight tabular-nums text-[var(--ok-fg)]">
              {formatTokens(tokensSaved)} <span className="text-xs font-normal opacity-80">Tokens</span>
            </div>
          </div>
        </div>

        {/* Visual Caller Source Breakdown */}
        {callerBreakdown.entries.length > 0 && (
          <div className="space-y-2 border-t border-[var(--border)] pt-2.5">
            <div className="flex items-center justify-between text-[11px] text-[var(--fg-muted)]">
              <span>使用来源分布（点击来源可筛选下方记录）</span>
              {callerFilter !== 'all' && (
                <button
                  type="button"
                  onClick={() => setCallerFilter('all')}
                  className="underline hover:text-[var(--fg)]"
                >
                  清除来源筛选
                </button>
              )}
            </div>
            <div className="flex h-2.5 w-full gap-0.5 overflow-hidden rounded-full bg-[var(--surface)] p-0.5">
              {callerBreakdown.entries.map(([caller, count]) => {
                const pct = callerBreakdown.total > 0 ? (count / callerBreakdown.total) * 100 : 0;
                return (
                  <div
                    key={caller}
                    className={`${callerDotClass(caller)} transition-all`}
                    style={{ width: `${Math.max(pct, 2)}%` }}
                    title={`${callerDisplayName(caller)}: ${count} 次 (${Math.round(pct)}%)`}
                  />
                );
              })}
            </div>
            <div className="flex flex-wrap gap-1.5">
              {callerBreakdown.entries.map(([caller, count]) => {
                const active = callerFilter === caller;
                const pct = callerBreakdown.total > 0 ? Math.round((count / callerBreakdown.total) * 100) : 0;
                return (
                  <button
                    key={caller}
                    type="button"
                    onClick={() => setCallerFilter(active ? 'all' : caller)}
                    className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs transition ${
                      active
                        ? 'border-[var(--fg)] bg-[var(--accent)] text-[var(--accent-fg)]'
                        : 'border-[var(--border)] bg-[var(--bg)] text-[var(--fg)] hover:border-[var(--fg-muted)]'
                    }`}
                  >
                    <CallerLogo caller={caller} size="sm" />
                    <span className="font-medium">{callerDisplayName(caller)}</span>
                    <span className={active ? 'opacity-80' : 'text-[var(--fg-muted)]'}>
                      {count} 次 ({pct}%)
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {/* Filter Bar (Full Mode) */}
        {!compact && (
          <div className="flex flex-wrap items-center gap-2 border-t border-[var(--border)] pt-2.5">
            <select
              value={callerFilter}
              onChange={(e) => setCallerFilter(e.target.value)}
              className="h-8 rounded-md border border-[var(--border)] bg-[var(--bg)] px-2 text-xs"
            >
              <option value="all">全部使用来源</option>
              {callerBreakdown.entries.map(([c]) => (
                <option key={c} value={c}>
                  {callerDisplayName(c)}
                </option>
              ))}
            </select>
            <select
              value={toolFilter}
              onChange={(e) => setToolFilter(e.target.value)}
              className="h-8 rounded-md border border-[var(--border)] bg-[var(--bg)] px-2 text-xs"
            >
              <option value="all">全部插件 / 动作</option>
              {toolOptions.map((t) => (
                <option key={t} value={t}>
                  {toolDisplayName(t)}
                </option>
              ))}
            </select>
            <select
              value={timeFilter}
              onChange={(e) => setTimeFilter(e.target.value as 'all' | 'hour' | 'today' | 'week')}
              className="h-8 rounded-md border border-[var(--border)] bg-[var(--bg)] px-2 text-xs"
            >
              <option value="all">全部时间</option>
              <option value="hour">最近 1 小时</option>
              <option value="today">今天</option>
              <option value="week">最近 7 天</option>
            </select>
            <span className="ml-auto text-xs text-[var(--fg-muted)]">
              匹配 {filteredEvents.length} 条
            </span>
          </div>
        )}

        {error && <StateBanner kind="error" message={error} />}

        {/* Usage Activity Table */}
        {visibleRows.length === 0 ? (
          <div className="rounded-md border border-dashed border-[var(--border)] py-6 text-center text-xs text-[var(--fg-muted)]">
            {loading ? '正在读取插件使用记录…' : '暂无插件/工具调用记录，当 Codex / Antigravity / Claude Code 调用 Loom 时会自动记录在这里。'}
          </div>
        ) : (
          <div className="overflow-x-auto rounded-md border border-[var(--border)]">
            <table className="w-full border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-[var(--border)] bg-[var(--surface)] text-[11px] text-[var(--fg-muted)]">
                  <th className="whitespace-nowrap px-3 py-2 font-medium">时间</th>
                  <th className="whitespace-nowrap px-3 py-2 font-medium">使用来源</th>
                  <th className="whitespace-nowrap px-3 py-2 font-medium">插件 / 动作</th>
                  <th className="px-3 py-2 font-medium">目标 / 备注</th>
                  <th className="whitespace-nowrap px-3 py-2 text-right font-medium">耗时</th>
                  <th className="whitespace-nowrap px-3 py-2 text-right font-medium">省 Token</th>
                  <th className="whitespace-nowrap px-3 py-2 font-medium">状态</th>
                </tr>
              </thead>
              <tbody>
                {visibleRows.map((ev) => {
                  const target = ev.files?.length ? ev.files.join(', ') : ev.note || '—';
                  const hasErr = ev.status === 'errors' || (ev.errorCount ?? 0) > 0;
                  return (
                    <tr
                      key={ev.id}
                      className="border-b border-[var(--border)]/60 last:border-0 hover:bg-[var(--surface)]"
                    >
                      <td className="whitespace-nowrap px-3 py-2 font-mono text-[11px] text-[var(--fg-muted)]">
                        {formatEventTime(ev.timestamp)}
                      </td>
                      <td className="whitespace-nowrap px-3 py-2">
                        <span className="inline-flex items-center gap-1.5 font-medium">
                          <CallerLogo caller={ev.caller} size="sm" />
                          {callerDisplayName(ev.caller)}
                        </span>
                      </td>
                      <td className="whitespace-nowrap px-3 py-2 font-medium">
                        {toolDisplayName(ev.tool)}
                      </td>
                      <td className="max-w-[260px] truncate px-3 py-2 font-mono text-[11px] text-[var(--fg-muted)]" title={target}>
                        {target}
                      </td>
                      <td className="whitespace-nowrap px-3 py-2 text-right font-mono text-[11px] text-[var(--fg-muted)]">
                        {ev.durationMs != null ? `${ev.durationMs}ms` : '—'}
                      </td>
                      <td className="whitespace-nowrap px-3 py-2 text-right font-mono text-[11px] text-[var(--ok-fg)]">
                        {ev.estimatedTokensSaved ? `-${formatTokens(ev.estimatedTokensSaved)}` : '—'}
                      </td>
                      <td className="whitespace-nowrap px-3 py-2">
                        <Badge tone={hasErr ? 'danger' : 'ok'}>
                          {hasErr ? `错误 ${ev.errorCount ?? ''}`.trim() : '正常'}
                        </Badge>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        {!compact && totalPages > 1 && (
          <div className="flex items-center justify-between pt-1 text-xs text-[var(--fg-muted)]">
            <span>
              第 {page} / {totalPages} 页
            </span>
            <div className="flex items-center gap-1.5">
              <Button variant="outline" size="sm" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>
                上一页
              </Button>
              <Button variant="outline" size="sm" disabled={page >= totalPages} onClick={() => setPage((p) => p + 1)}>
                下一页
              </Button>
            </div>
          </div>
        )}
      </Card>
    </div>
  );
}
