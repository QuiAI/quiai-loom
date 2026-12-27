import { readWorkspace } from '@/lib/workspaceReads';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogTitle } from '@/components/ui/dialog';
import type { ActivePluginCall } from '@quiai/loom-protocol';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, CheckCircle2, LockOpen, Play, Radio, RefreshCw, ShieldCheck, Square } from 'lucide-react';
import { toast } from 'sonner';
import {
  monitorBridge,
  type FileLockEntry,
  type TelemetryEventItem,

} from '@/bridge/monitor';
import { bridge } from '@/bridge/tauri';
import { TelemetryTable } from '@/components/TelemetryTable';
import { MechanicalCharts } from '@/components/MechanicalCharts';
import { QpilotEventsCard } from '@/components/QpilotEventsCard';
import { MechanicalLoomRig } from '@/components/MechanicalLoomRig';
import { Badge, Button, Card, StateBanner } from '@/components/ui/primitives';
import { computeGateCompliance } from '@/lib/gateAudit';
import {
  averageDuration,
  callerDisplayName,
  formatEventTime,
  eventOwner,
} from '@/lib/telemetryDisplay';
import { useAppStore } from '@/stores/useAppStore';

const PAGE_SIZE = 12;

function usePluginActivity(online: string[]) {
  const [calls, setCalls] = useState<ActivePluginCall[] | null>(null);
  useEffect(() => {
    setCalls(null);
    let stopped = false;
    const live = new Map<string, ActivePluginCall[]>();
    const publish = () => setCalls(live.size ? [...live.values()].flat() : null);
    const cleanups = online.map(root => {
      let revision: number | undefined;
      let timer: number;
      async function watch() {
        try {
          const next = await monitorBridge.watchActivity(root, revision);
          if (stopped) return;
          if (next.revision !== revision) {
            live.set(root, next.activeCalls);
            publish();
          }
          revision = next.revision;
          timer = window.setTimeout(watch, 80);
        } catch {
          if (stopped) return;
          live.delete(root);
          publish();
          revision = undefined;
          timer = window.setTimeout(watch, 3000);
        }
      }
      void watch();
      return () => window.clearTimeout(timer);
    });
    return () => { stopped = true; cleanups.forEach(fn=>fn()); };
  }, [online]);
  return calls;
}

export function MonitorPage({ roots }: { roots: string[] }) {
  const { plugins } = useAppStore();
  const [online, setOnline] = useState<string[]>([]);
  const [failed, setFailed] = useState(0);
  const [confirm, setConfirm] = useState<'stop'|'unlock'>();
  const [acting,setActing] = useState(false);
  const controller = useRef<AbortController | null>(null);
  const pluginList = plugins.status === 'ready' ? plugins.data : [];
  const [mergedEvents,setEvents] = useState<TelemetryEventItem[]>([]);
  const [locks, setLocks] = useState<FileLockEntry[]>([]);
  const [loading, setLoading] = useState(false);
  const activeCalls = usePluginActivity(online);

  // Interactive Rig <-> Bottom Table filters
  const [selectedCaller, setSelectedCaller] = useState<string | null>(null);
  const [selectedPlugin, setSelectedPlugin] = useState<string | null>(null);
  const [timeFilter, setTimeFilter] = useState<'all' | 'hour' | 'today' | 'week'>('all');
  const [page, setPage] = useState(1);

  const loadAll = useCallback(async (silent = false) => {
    if (controller.current && silent) return;
    controller.current?.abort();
    const current = new AbortController();
    controller.current = current;
    if (!silent) setLoading(true);
    try {
      const rows = await readWorkspace(roots, root => Promise.allSettled([
        monitorBridge.queryTelemetry(root),
        monitorBridge.dbQueryTelemetryHistory(root, 500),
        monitorBridge.queryFileLocks(root),
        bridge.queryDaemonHealth(root),
      ]), current.signal);
      if (current.signal.aborted) return;
      const connected: string[] = [];
      const events = new Map<string,TelemetryEventItem>();
      const files: FileLockEntry[] = [];
      let failures=0;
      rows.forEach((row,index)=>{
        if (!row.data) { failures++; return; }
        const [live,hist,locks,health] = row.data;
        if (row.data.some(r=>r.status==='rejected')) failures++;
        if (health.status==='fulfilled' && health.value.status==='ready') connected.push(row.root);
        if (locks.status==='fulfilled') files.push(...locks.value);
        for (const e of [...(hist.status==='fulfilled'?hist.value:[]), ...(live.status==='fulfilled'?live.value.events??[]:[])]) {
          if (!e?.id) continue;
          const id = index+':'+e.id;
          events.set(id,{...e,id, files:e.files?.map(file=>file.split(/[\\/]/).pop()!)});
        }
      });
      setFailed(failures);
      setOnline(prev=>prev.length===connected.length && prev.every((r,i)=>r===connected[i]) ? prev : connected);
      setLocks(files);
      setEvents([...events.values()].sort((a,b)=>Date.parse(b.timestamp)-Date.parse(a.timestamp)));
    } finally {
      if (!current.signal.aborted) { setLoading(false); controller.current=null; }
    }
  },[roots]);

  useEffect(()=>{
    void loadAll();
    const timer = window.setInterval(()=>{if (!document.hidden) void loadAll(true);},3000);
    return ()=>{controller.current?.abort();window.clearInterval(timer);};
  },[loadAll]);

  const filteredEvents = useMemo(() => {
    const now = Date.now();
    const dayStart = new Date();
    dayStart.setHours(0, 0, 0, 0);
    return mergedEvents.filter((e) => {
      if (selectedCaller && (e.caller || 'unknown') !== selectedCaller) return false;
      if (selectedPlugin && eventOwner(e) !== selectedPlugin) return false;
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

  async function operate(action:'start'|'stop'|'unlock') {
    setConfirm(undefined);
    setActing(true);
    try {
      const targets = action==='start' ? roots.filter(r=>!online.includes(r)) : action==='stop' ? online : roots;
      const rows = await readWorkspace(targets, async root => {
        if (action==='unlock') await monitorBridge.unlockFileLock(root,undefined,true);
        else if (action==='start') await bridge.startDaemon(root);
        else await bridge.stopDaemon(root);
      },new AbortController().signal);
      const failures = rows.filter(r=>'error' in r).length;
      if (failures) toast.error(failures+' 项操作失败，请检查服务状态。');
      else toast.success(action==='unlock'?'已释放文件锁':action==='stop'?'Daemon 已停止':'Daemon 已启动');
      await loadAll();
    } finally { setActing(false); }
  }

  const gateAudit = useMemo(
    () => computeGateCompliance(pluginList, mergedEvents),
    [pluginList, mergedEvents],
  );

  const totalPages = Math.max(1, Math.ceil(filteredEvents.length / PAGE_SIZE));
  const visibleRows = filteredEvents.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);

  return (
    <div className="mx-auto flex max-w-6xl flex-col gap-4">
      <Dialog open={!!confirm} onOpenChange={open=>{if(!open)setConfirm(undefined);}}>
        <DialogContent>
          <DialogTitle>{confirm==='stop'?'停止在线服务？':'释放全部文件锁？'}</DialogTitle>
          <DialogDescription>将影响当前监控范围内所有相关服务，正在执行的任务可能中断。</DialogDescription>
          <DialogFooter>
            <Button variant="outline" onClick={()=>setConfirm(undefined)}>取消</Button>
            <Button onClick={()=>{if(confirm)void operate(confirm);}}>确认</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      {!!failed && <StateBanner kind="error" message={failed+' 个服务未返回完整监控数据。'} />}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="text-lg font-semibold tracking-tight">实时机械调度监控 · {online.length}/{roots.length} 在线</h1>
          <p className="text-xs text-[var(--fg-muted)]">
            流光仅显示正在执行的插件调用。点击节点可筛选下方历史记录。
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="outline" size="sm" disabled={acting || loading} onClick={() => online.length === roots.length ? setConfirm('stop') : void operate('start')}>
            {online.length === roots.length ? <Square className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
            {online.length === roots.length ? '停止 Daemon' : '启动 Daemon'}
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
            {locks.slice(0, 3).map((l,i) => (
              <Badge key={`${i}-${l.file}-${l.sessionId}`} tone="warning">
                {l.file.split(/[\\/]/).pop()} ({l.caller})
              </Badge>
            ))}
          </div>
          <Button variant="outline" size="sm" disabled={acting} onClick={() => setConfirm('unlock')}>
            全部释放
          </Button>
        </Card>
      )}

      {/* Tier 1: Mechanical Loom Dispatch Visualizer */}
      <MechanicalLoomRig
        events={mergedEvents}
        plugins={pluginList}
        daemonOnline={online.length > 0}
        totalCalls={mergedEvents.length}
        avgLatencyMs={averageDuration(mergedEvents)}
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

      {/* Tier 1.6: Fault-Isolated QuiAI Pilot Live Verification Micro-Scene */}
      <QpilotEventsCard
        projectRoot=""
        enabled={pluginList.some((p) => p.id === 'quiteer-pilot' && p.enabled)}
      />

      {/* Tier 2: Precision Mechanical Charts */}
      <MechanicalCharts events={mergedEvents} plugins={pluginList} />

      {/* Tier 3 (Bottom): Raw Traceable Telemetry Table */}
      <Card className="space-y-3 p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <span className="text-sm font-medium">调用明细表</span>
            <Badge tone="neutral">{filteredEvents.length} 条</Badge>
          </div>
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
        </div>

        <div className="space-y-2.5">
          {visibleRows.length === 0 ? (
            <StateBanner kind="empty" message="当前筛选条件下暂无调用记录" />
          ) : (
            <TelemetryTable events={visibleRows} />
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
        </div>
      </Card>
    </div>
  );
}
