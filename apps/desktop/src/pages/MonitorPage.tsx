import { useCallback, useEffect, useState } from 'react';
import { Activity, FileCode2, GitCompare, LockOpen, Play, RefreshCw, Square } from 'lucide-react';
import { bridge } from '@/bridge/tauri';
import { toast } from 'sonner';
import {
  monitorBridge,
  type AgentTaskPacket,
  type BranchOverlapEntry,
  type DiagnosticsResult,
  type FileLockEntry,
  type TaskPacketListItem,
  type TelemetrySnapshot,
} from '@/bridge/monitor';
import { Badge, Button, Card, StateBanner } from '@/components/ui/primitives';
import { PluginUsagePanel } from '@/components/PluginUsagePanel';
import { useAppStore } from '@/stores/useAppStore';

export function MonitorPage() {
  const { projectRoot, daemon, refreshAll } = useAppStore();
  const [diag, setDiag] = useState<DiagnosticsResult | null>(null);
  const [telemetry, setTelemetry] = useState<TelemetrySnapshot | null>(null);
  const [locks, setLocks] = useState<FileLockEntry[]>([]);
  const [overlaps, setOverlaps] = useState<BranchOverlapEntry[]>([]);
  const [tasks, setTasks] = useState<TaskPacketListItem[]>([]);
  const [activePacket, setActivePacket] = useState<AgentTaskPacket | null>(null);
  const [loading, setLoading] = useState(false);
  const [linting, setLinting] = useState(false);

  const loadAll = useCallback(async () => {
    if (!projectRoot) return;
    setLoading(true);
    try {
      const [d, tel, lks, ov, tks] = await Promise.allSettled([
        monitorBridge.queryDiagnostics(projectRoot),
        monitorBridge.queryTelemetry(projectRoot),
        monitorBridge.queryFileLocks(projectRoot),
        monitorBridge.queryBranchOverlaps(projectRoot),
        monitorBridge.queryTasks(projectRoot),
      ]);
      if (d.status === 'fulfilled') setDiag(d.value);
      if (tel.status === 'fulfilled') setTelemetry(tel.value);
      if (lks.status === 'fulfilled') setLocks(lks.value);
      if (ov.status === 'fulfilled') setOverlaps(ov.value.files);
      if (tks.status === 'fulfilled') setTasks(tks.value);
    } finally {
      setLoading(false);
    }
  }, [projectRoot]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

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

  const handleUnlock = async (file?: string, all = false) => {
    if (!projectRoot) return;
    try {
      await monitorBridge.unlockFileLock(projectRoot, file, all);
      toast.success(all ? '已释放全部文件锁' : `已释放锁：${file}`);
      await loadAll();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    }
  };

  const handleInspectPacket = async (taskId: string) => {
    if (!projectRoot) return;
    try {
      const pkt = await monitorBridge.queryTaskPacket(projectRoot, taskId);
      setActivePacket(pkt);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    }
  };

  if (!projectRoot) {
    return (
      <StateBanner
        kind="empty"
        title="未选择工作区"
        description="请先在左侧选择工作区以查看真实诊断、多 Agent 文件锁与遥测事件。"
      />
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="text-lg font-semibold tracking-tight">监控 · 诊断、文件锁与遥测</h1>
          <p className="text-xs text-[var(--fg-muted)]">
            实时观测 Oxlint / 类型诊断、多 Agent 文件锁竞争、分支文件重叠与节省 Token 遥测
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button variant="outline" size="sm" onClick={() => void handleDaemon(daemon.status !== 'ready')}>
            {daemon.status === 'ready' ? <Square className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
            {daemon.status === 'ready' ? '停止 Daemon' : '启动 Daemon'}
          </Button>
          <Button variant="primary" size="sm" disabled={linting} onClick={() => void handleLint()}>
            <Play className="h-3.5 w-3.5" />
            {linting ? '诊断中…' : '立即增量诊断'}
          </Button>
          <Button variant="outline" size="sm" disabled={loading} onClick={() => void loadAll()}>
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            刷新
          </Button>
        </div>
      </div>

      <PluginUsagePanel />

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Card className="p-3.5">
          <div className="text-xs text-[var(--fg-muted)]">诊断错误</div>
          <div className="mt-1 text-2xl font-semibold">{diag?.errorCount ?? diag?.diagnostics?.length ?? 0}</div>
        </Card>
        <Card className="p-3.5">
          <div className="text-xs text-[var(--fg-muted)]">活跃文件锁</div>
          <div className="mt-1 text-2xl font-semibold">{locks.length}</div>
        </Card>
        <Card className="p-3.5">
          <div className="text-xs text-[var(--fg-muted)]">分支重叠文件</div>
          <div className="mt-1 text-2xl font-semibold">{overlaps.length}</div>
        </Card>
        <Card className="p-3.5">
          <div className="text-xs text-[var(--fg-muted)]">累计节省 Token</div>
          <div className="mt-1 text-2xl font-semibold">
            {(telemetry?.estimatedTokensSaved ?? 0).toLocaleString()}
          </div>
        </Card>
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <Card className="space-y-3 p-4">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2 text-sm font-semibold">
              <LockOpen className="h-4 w-4 text-[var(--fg-muted)]" />
              多 Agent 文件锁 ({locks.length})
            </div>
            {locks.length > 0 && (
              <Button variant="outline" size="sm" onClick={() => void handleUnlock(undefined, true)}>
                全部释放
              </Button>
            )}
          </div>
          {locks.length === 0 ? (
            <p className="text-xs text-[var(--fg-muted)]">当前无活跃文件锁。</p>
          ) : (
            <div className="space-y-1.5">
              {locks.map((l) => (
                <div
                  key={`${l.file}-${l.sessionId}`}
                  className="flex items-center justify-between gap-2 rounded border border-[var(--border)] px-2.5 py-2 text-xs"
                >
                  <div className="min-w-0">
                    <div className="truncate font-mono">{l.file}</div>
                    <div className="text-[11px] text-[var(--fg-muted)]">
                      持有者：{l.caller} {l.taskHint ? `· ${l.taskHint}` : ''}
                    </div>
                  </div>
                  <Button variant="outline" size="sm" onClick={() => void handleUnlock(l.file, false)}>
                    释放
                  </Button>
                </div>
              ))}
            </div>
          )}
        </Card>

        <Card className="space-y-3 p-4">
          <div className="flex items-center gap-2 text-sm font-semibold">
            <GitCompare className="h-4 w-4 text-[var(--fg-muted)]" />
            并行分支重叠预警 ({overlaps.length})
          </div>
          {overlaps.length === 0 ? (
            <p className="text-xs text-[var(--fg-muted)]">各 Worktree 分支修改无文件冲突。</p>
          ) : (
            <div className="space-y-1.5">
              {overlaps.map((o) => (
                <div
                  key={o.file}
                  className="flex items-center justify-between gap-2 rounded border border-amber-500/40 bg-amber-500/5 px-2.5 py-2 text-xs"
                >
                  <span className="truncate font-mono">{o.file}</span>
                  <div className="flex flex-wrap gap-1">
                    {o.branches.map((b) => (
                      <Badge key={b} tone="warning">
                        {b}
                      </Badge>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          )}
        </Card>
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <Card className="space-y-2.5 p-4">
          <div className="flex items-center gap-2 text-sm font-semibold">
            <Activity className="h-4 w-4 text-[var(--fg-muted)]" />
            近期遥测调用 ({telemetry?.events?.length ?? 0})
          </div>
          <div className="max-h-64 space-y-1.5 overflow-auto">
            {(telemetry?.events ?? []).slice(0, 20).map((ev) => (
              <div
                key={ev.id}
                className="flex items-center justify-between gap-2 rounded border border-[var(--border)] px-2.5 py-1.5 text-xs"
              >
                <div className="min-w-0">
                  <span className="font-mono font-medium">{ev.tool}</span>
                  <span className="ml-2 text-[var(--fg-muted)]">{ev.caller}</span>
                </div>
                <div className="flex items-center gap-1.5">
                  {ev.durationMs != null && <Badge tone="neutral">{ev.durationMs}ms</Badge>}
                  {ev.estimatedTokensSaved ? <Badge tone="success">-{ev.estimatedTokensSaved} tok</Badge> : null}
                </div>
              </div>
            ))}
          </div>
        </Card>

        <Card className="space-y-2.5 p-4">
          <div className="flex items-center gap-2 text-sm font-semibold">
            <FileCode2 className="h-4 w-4 text-[var(--fg-muted)]" />
            Agent 任务包 ({tasks.length})
          </div>
          {tasks.length === 0 ? (
            <p className="text-xs text-[var(--fg-muted)]">暂无缓存的任务包。</p>
          ) : (
            <div className="max-h-40 space-y-1.5 overflow-auto">
              {tasks.map((t) => (
                <div
                  key={t.taskId}
                  className="flex items-center justify-between gap-2 rounded border border-[var(--border)] px-2.5 py-1.5 text-xs"
                >
                  <span className="truncate font-medium">{t.title || t.taskId}</span>
                  <Button variant="outline" size="sm" onClick={() => void handleInspectPacket(t.taskId)}>
                    查看
                  </Button>
                </div>
              ))}
            </div>
          )}
          {activePacket && (
            <pre className="max-h-48 overflow-auto whitespace-pre-wrap rounded bg-[var(--surface)]/50 p-2.5 text-[11px]">
              {activePacket.compactPrompt || activePacket.content || JSON.stringify(activePacket, null, 2)}
            </pre>
          )}
        </Card>
      </div>
    </div>
  );
}
