import type { ActivePluginCall } from '@shadow/protocol';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { AlertTriangle, CheckCircle2, LockOpen, Play, Radio, RefreshCw, Search, ShieldCheck, Square } from 'lucide-react';
import { toast } from 'sonner';
import {
  monitorBridge,
  type DiagnosticsResult,
  type FileLockEntry,
  type TelemetryEventItem,
  type TelemetrySnapshot,
} from '@/bridge/monitor';
import { bridge } from '@/bridge/tauri';
import { CallerLogo } from '@/components/CallerLogo';
import { MechanicalCharts } from '@/components/MechanicalCharts';
import { QpilotEventsCard } from '@/components/QpilotEventsCard';
import { inferMonitorPluginId, MechanicalLoomRig } from '@/components/MechanicalLoomRig';
import { Badge, Button, Card, StateBanner } from '@/components/ui/primitives';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { computeGateCompliance } from '@/lib/gateAudit';
import {
  callerDisplayName,
  formatEventTime,
  formatTokens,
  toolDisplayName,
} from '@/lib/telemetryDisplay';
import { useAppStore } from '@/stores/useAppStore';

const PAGE_SIZE = 12;

function usePluginActivity(projectRoot: string, online: boolean) {
  const [calls, setCalls] = useState<ActivePluginCall[] | null>(null);
  useEffect(() => {
    setCalls(null);
    if (!projectRoot || !online) return;
    let stopped = false;
    let retry: number | undefined;
    let revision: number | undefined;
    const watch = async () => {
      try {
        const next = await monitorBridge.watchActivity(projectRoot, revision);
        if (stopped) return;
        if (next.revision !== revision) setCalls(next.activeCalls);
        revision = next.revision;
        void watch();
      } catch {
        if (stopped) return;
        setCalls(null);
        revision = undefined;
        retry = window.setTimeout(watch, 3000);
      }
    };
    void watch();
    return () => {
      stopped = true;
      window.clearTimeout(retry);
    };
  }, [projectRoot, online]);
  return online ? calls : null;
}

export function MonitorPage() {
  const root = useAppStore(state => state.projectRoot);
  if (!root) return <StateBanner kind="empty" title="未选择工作区" description="请先在左侧选择工作区。" />;
  return <WorkspaceMonitor key={root} />;
}

function WorkspaceMonitor() {
  const { projectRoot, daemon, plugins, refreshAll } = useAppStore();
  const pluginList = plugins.status === 'ready' ? plugins.data : [];

  const [snapshot, setSnapshot] = useState<TelemetrySnapshot | null>(null);
  const [historyEvents, setHistoryEvents] = useState<TelemetryEventItem[]>([]);
  const [diag, setDiag] = useState<DiagnosticsResult | null>(null);
  const [locks, setLocks] = useState<FileLockEntry[]>([]);
  const [loading, setLoading] = useState(false);
  const [linting, setLinting] = useState(false);
  const activeCalls = usePluginActivity(projectRoot, daemon.status === 'ready');

  // Interactive Rig <-> Bottom Table filters
  const [selectedCaller, setSelectedCaller] = useState<string | null>(null);
  const [selectedPlugin, setSelectedPlugin] = useState<string | null>(null);
  const [timeFilter, setTimeFilter] = useState<'all' | 'hour' | 'today' | 'week'>('all');
  const [tableTab, setTableTab] = useState<'telemetry' | 'diagnostics'>('telemetry');
  const [diagQuery, setDiagQuery] = useState('');
  const [page, setPage] = useState(1);

  const loadAll = useCallback(
    async (silent = false) => {
      if (!projectRoot) return;
      if (!silent) setLoading(true);
      try {
        const [live, hist, d, lks] = await Promise.allSettled([
          monitorBridge.queryTelemetry(projectRoot),
          monitorBridge.dbQueryTelemetryHistory(projectRoot, 500),
          monitorBridge.queryDiagnostics(projectRoot),
          monitorBridge.queryFileLocks(projectRoot),
        ]);
        if (live.status === 'fulfilled') setSnapshot(live.value);
        if (hist.status === 'fulfilled') setHistoryEvents(hist.value);
        if (d.status === 'fulfilled') setDiag(d.value);
        if (lks.status === 'fulfilled') setLocks(lks.value);
      } finally {
        if (!silent) setLoading(false);
      }
    },
    [projectRoot],
  );

  useEffect(() => {
    void loadAll(false);
  }, [loadAll]);

  // Refresh historical metrics separately from the live activity stream.
  useEffect(() => {
    if (!projectRoot) return;
    const timer = window.setInterval(() => {
      if (!document.hidden) void loadAll(true);
    }, 3000);
    return () => window.clearInterval(timer);
  }, [projectRoot, loadAll]);

  const mergedEvents = useMemo(() => {
    const byId = new Map<string, TelemetryEventItem>();
    for (const e of historyEvents) if (e?.id) byId.set(e.id, e);
    for (const e of snapshot?.events ?? []) if (e?.id) byId.set(e.id, e);
    return Array.from(byId.values()).sort(
      (a, b) => (Date.parse(b.timestamp) || 0) - (Date.parse(a.timestamp) || 0),
    );
  }, [historyEvents, snapshot]);

  const filteredEvents = useMemo(() => {
    const now = Date.now();
    const dayStart = new Date();
    dayStart.setHours(0, 0, 0, 0);
    return mergedEvents.filter((e) => {
      if (selectedCaller && (e.caller || 'unknown') !== selectedCaller) return false;
      if (selectedPlugin && inferMonitorPluginId(e) !== selectedPlugin) return false;
      if (timeFilter !== 'all') {
        const ts = Date.parse(e.timestamp) || 0;
        if (timeFilter === 'hour' && now - ts > 3_600_000) return false;
        if (timeFilter === 'today' && ts < dayStart.getTime()) return false;
        if (timeFilter === 'week' && now - ts > 7 * 86_400_000) return false;
      }
      return true;
    });
  }, [mergedEvents, selectedCaller, selectedPlugin, timeFilter]);

  useEffect(() => {
    setPage(1);
  }, [selectedCaller, selectedPlugin, timeFilter]);

  const filteredDiagnostics = useMemo(() => {
    const items = diag?.diagnostics ?? [];
    const q = diagQuery.trim().toLowerCase();
    if (!q) return items;
    return items.filter((d) => `${d.file ?? ''} ${d.rule ?? ''} ${d.message}`.toLowerCase().includes(q));
  }, [diag, diagQuery]);

  const totalCalls = Math.max(snapshot?.totalCalls ?? 0, mergedEvents.length);
  const avgLatencyMs =
    snapshot?.avgLatencyMs ||
    (mergedEvents.length > 0
      ? Math.round(mergedEvents.reduce((acc, e) => acc + (e.durationMs ?? 0), 0) / mergedEvents.length)
      : 0);
  const tokensSaved = Math.max(
    Number(snapshot?.totalTokensSaved) || 0,
    Number(snapshot?.estimatedTokensSaved) || 0,
    mergedEvents.reduce((acc, e) => acc + (Number(e.estimatedTokensSaved) || 0), 0),
  );

  const handleDaemon = async (start: boolean) => {
    if (!projectRoot) return;
    try {
      if (start) await bridge.startDaemon(projectRoot);
      else await bridge.stopDaemon(projectRoot);
      toast.success(start ? 'Daemon 已启动' : 'Daemon 已停止');
      await refreshAll();
      await loadAll();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    }
  };

  const handleLint = async () => {
    if (!projectRoot) return;
    setLinting(true);
    try {
      await monitorBridge.triggerLint(projectRoot);
      toast.success('增量诊断已完成');
      await loadAll();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setLinting(false);
    }
  };

  const handleUnlockAll = async () => {
    if (!projectRoot) return;
    try {
      await monitorBridge.unlockFileLock(projectRoot, undefined, true);
      toast.success('已释放全部文件锁');
      await loadAll();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    }
  };

  const gateAudit = useMemo(
    () => computeGateCompliance(pluginList, mergedEvents),
    [pluginList, mergedEvents],
  );

  const totalPages = Math.max(1, Math.ceil(filteredEvents.length / PAGE_SIZE));
  const visibleRows = filteredEvents.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);

  return (
    <div className="mx-auto flex max-w-6xl flex-col gap-4">
      {/* Header Controls */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="text-lg font-semibold tracking-tight">实时机械调度监控</h1>
          <p className="text-xs text-[var(--fg-muted)]">
            流光仅显示正在执行的插件调用。点击节点可筛选下方历史记录。
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="outline" size="sm" onClick={() => void handleDaemon(daemon.status !== 'ready')}>
            {daemon.status === 'ready' ? <Square className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
            {daemon.status === 'ready' ? '停止 Daemon' : '启动 Daemon'}
          </Button>
          <Button variant="primary" size="sm" disabled={linting} onClick={() => void handleLint()}>
            <Play className="h-3.5 w-3.5" />
            {linting ? '诊断中…' : '立即增量诊断'}
          </Button>
          <Button variant="outline" size="icon" disabled={loading} onClick={() => void loadAll(false)} title="刷新">
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
          </Button>
        </div>
      </div>

      {/* Conditional Active File Locks Banner (hidden when 0) */}
      {locks.length > 0 && (
        <Card className="flex flex-wrap items-center justify-between gap-2 border-amber-500/40 bg-amber-500/8 px-4 py-2.5 text-xs">
          <div className="flex flex-wrap items-center gap-2">
            <LockOpen className="h-4 w-4 text-amber-500" />
            <span className="font-medium">当前有 {locks.length} 个活跃文件锁：</span>
            {locks.slice(0, 3).map((l) => (
              <Badge key={`${l.file}-${l.sessionId}`} tone="warning">
                {l.file} ({l.caller})
              </Badge>
            ))}
          </div>
          <Button variant="outline" size="sm" onClick={() => void handleUnlockAll()}>
            全部释放
          </Button>
        </Card>
      )}

      {/* Tier 1: Mechanical Loom Dispatch Visualizer */}
      <MechanicalLoomRig
        events={mergedEvents}
        plugins={pluginList}
        daemonOnline={daemon.status === 'ready'}
        totalCalls={totalCalls}
        avgLatencyMs={avgLatencyMs}
        tokensSaved={tokensSaved}
        selectedCaller={selectedCaller}
        selectedPlugin={selectedPlugin}
        onSelectCaller={setSelectedCaller}
        onSelectPlugin={setSelectedPlugin}
        activeCalls={activeCalls}
      />

      {/* Tier 1.5: Gate Compliance Audit Strip */}
      {gateAudit.items.length > 0 && (
        <Card className="space-y-2.5 border-[var(--border)] bg-[var(--surface)]/90 p-3.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <ShieldCheck className="h-4 w-4 text-[var(--neon)]" />
              <span className="text-xs font-semibold tracking-tight">门禁履约审计</span>
              <Badge tone="ok">已履约 {gateAudit.fulfilledCount}</Badge>
              {gateAudit.bypassedCount > 0 && (
                <Badge tone="warning">未过检 {gateAudit.bypassedCount}</Badge>
              )}
              <Badge tone="neutral">按词 / 待命 {gateAudit.standbyCount}</Badge>
            </div>
            <span className="font-mono text-[10px] text-[var(--fg-muted)]">
              {gateAudit.sessionStartedAt
                ? `最近门禁会话 ${formatEventTime(gateAudit.sessionStartedAt)} · 点击芯片过滤明细`
                : '近 30 分钟会话窗口 · 点击芯片过滤明细'}
            </span>
          </div>

          <div className="flex flex-wrap gap-1.5">
            {gateAudit.items.map((item) => {
              const isSelected = selectedPlugin === item.plugin.id || selectedPlugin === item.canonicalId;
              const styleMap = {
                fulfilled: 'border-emerald-500/35 bg-emerald-500/8 text-emerald-600 dark:text-emerald-300',
                bypassed: 'border-amber-500/45 bg-amber-500/10 text-amber-700 dark:text-amber-300',
                standby: 'border-[var(--border)] bg-[var(--bg)] text-[var(--fg-muted)]',
              } as const;
              return (
                <button
                  key={item.plugin.id}
                  type="button"
                  title={item.reason}
                  onClick={() =>
                    setSelectedPlugin((prev) => (prev === item.plugin.id ? null : item.plugin.id))
                  }
                  className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-[11px] font-medium transition ${
                    styleMap[item.status]
                  } ${isSelected ? 'ring-1 ring-[var(--neon)]' : 'hover:border-[var(--border-strong)]'}`}
                >
                  {item.status === 'fulfilled' && <CheckCircle2 className="h-3 w-3 shrink-0" />}
                  {item.status === 'bypassed' && (
                    <AlertTriangle className="h-3 w-3 shrink-0 animate-pulse" />
                  )}
                  {item.status === 'standby' && <Radio className="h-3 w-3 shrink-0 opacity-65" />}
                  <span>{item.plugin.name}</span>
                  <span className="font-mono text-[10px] opacity-80">
                    {item.status === 'fulfilled'
                      ? `×${item.sessionCalls}`
                      : item.status === 'bypassed'
                        ? '未过检'
                        : item.tier === 'datasource'
                          ? '按词待命'
                          : '待命'}
                  </span>
                </button>
              );
            })}
          </div>
        </Card>
      )}

      {/* Tier 1.6: Fault-Isolated Quiteer Pilot Live Verification Micro-Scene */}
      <QpilotEventsCard
        projectRoot={projectRoot}
        enabled={pluginList.some((p) => p.id === 'quiteer-pilot' && p.enabled)}
      />

      {/* Tier 2: Precision Mechanical Charts */}
      <MechanicalCharts events={mergedEvents} plugins={pluginList} />

      {/* Tier 3 (Bottom): Raw Traceable Telemetry & Diagnostics Tables */}
      <Card className="space-y-3 p-4">
        <Tabs value={tableTab} onValueChange={(v) => setTableTab(v as 'telemetry' | 'diagnostics')}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <TabsList>
              <TabsTrigger value="telemetry">调用明细表 ({filteredEvents.length})</TabsTrigger>
              <TabsTrigger value="diagnostics">
                代码诊断明细 ({diag?.errorCount ?? 0} 错 / {diag?.warningCount ?? 0} 警)
              </TabsTrigger>
            </TabsList>

            {tableTab === 'telemetry' ? (
              <div className="flex flex-wrap items-center gap-2">
                {(selectedCaller || selectedPlugin) && (
                  <Badge tone="ok">
                    已锁定：{selectedCaller ? callerDisplayName(selectedCaller) : selectedPlugin}
                  </Badge>
                )}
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
              </div>
            ) : (
              <div className="relative">
                <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-[var(--fg-muted)]" />
                <input
                  value={diagQuery}
                  onChange={(e) => setDiagQuery(e.target.value)}
                  placeholder="过滤文件路径或报错…"
                  className="h-8 w-52 rounded-md border border-[var(--border)] bg-[var(--bg)] pl-8 pr-2 text-xs"
                />
              </div>
            )}
          </div>

          <TabsContent value="telemetry" className="mt-3 space-y-2.5">
            {visibleRows.length === 0 ? (
              <StateBanner kind="empty" message="当前筛选条件下暂无调用记录" />
            ) : (
              <div className="overflow-x-auto rounded-lg border border-[var(--border)]">
                <table className="w-full border-collapse text-left text-xs">
                  <thead>
                    <tr className="border-b border-[var(--border)] bg-[var(--surface)] text-[11px] text-[var(--fg-muted)]">
                      <th className="whitespace-nowrap px-3 py-2 font-medium">时间</th>
                      <th className="whitespace-nowrap px-3 py-2 font-medium">Harness 来源</th>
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
                          <td className="whitespace-nowrap px-3 py-2 font-medium">{toolDisplayName(ev.tool)}</td>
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

            {totalPages > 1 && (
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
          </TabsContent>

          <TabsContent value="diagnostics" className="mt-3">
            {filteredDiagnostics.length === 0 ? (
              <StateBanner kind="empty" message={diag ? '当前没有匹配的诊断问题' : '点击右上角「立即增量诊断」扫描项目代码'} />
            ) : (
              <div className="max-h-80 overflow-auto rounded-lg border border-[var(--border)]">
                <table className="w-full border-collapse text-left text-xs">
                  <thead>
                    <tr className="border-b border-[var(--border)] bg-[var(--surface)] text-[11px] text-[var(--fg-muted)]">
                      <th className="whitespace-nowrap px-3 py-2 font-medium">级别</th>
                      <th className="px-3 py-2 font-medium">文件位置</th>
                      <th className="px-3 py-2 font-medium">问题描述</th>
                      <th className="whitespace-nowrap px-3 py-2 font-medium">规则</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredDiagnostics.slice(0, 60).map((d, idx) => (
                      <tr
                        key={`${d.file ?? ''}-${d.line ?? 0}-${idx}`}
                        className="border-b border-[var(--border)]/60 last:border-0 hover:bg-[var(--surface)]"
                      >
                        <td className="whitespace-nowrap px-3 py-2">
                          <Badge tone={d.severity === 'error' ? 'danger' : 'warning'}>
                            {d.severity === 'error' ? '错误' : '警告'}
                          </Badge>
                        </td>
                        <td className="max-w-[260px] truncate px-3 py-2 font-mono text-[11px]" title={d.file}>
                          {d.file || '—'}
                          {d.line ? `:${d.line}` : ''}
                        </td>
                        <td className="px-3 py-2 text-[var(--fg)]">{d.message}</td>
                        <td className="whitespace-nowrap px-3 py-2 font-mono text-[11px] text-[var(--fg-muted)]">
                          {d.rule || '—'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </TabsContent>
        </Tabs>
      </Card>
    </div>
  );
}
