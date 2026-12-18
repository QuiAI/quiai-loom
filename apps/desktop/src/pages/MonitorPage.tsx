import { useCallback, useEffect, useMemo, useState } from 'react';
import { AlertCircle, LockOpen, Play, RefreshCw, Search, Square } from 'lucide-react';
import { toast } from 'sonner';
import {
  monitorBridge,
  type DiagnosticsResult,
  type FileLockEntry,
} from '@/bridge/monitor';
import { bridge } from '@/bridge/tauri';
import { PluginUsagePanel } from '@/components/PluginUsagePanel';
import { Badge, Button, Card, StateBanner } from '@/components/ui/primitives';
import { useAppStore } from '@/stores/useAppStore';

export function MonitorPage() {
  const { projectRoot, daemon, refreshAll } = useAppStore();
  const [diag, setDiag] = useState<DiagnosticsResult | null>(null);
  const [locks, setLocks] = useState<FileLockEntry[]>([]);
  const [diagQuery, setDiagQuery] = useState('');
  const [loading, setLoading] = useState(false);
  const [linting, setLinting] = useState(false);

  const loadAll = useCallback(async () => {
    if (!projectRoot) return;
    setLoading(true);
    try {
      const [d, lks] = await Promise.allSettled([
        monitorBridge.queryDiagnostics(projectRoot),
        monitorBridge.queryFileLocks(projectRoot),
      ]);
      if (d.status === 'fulfilled') setDiag(d.value);
      if (lks.status === 'fulfilled') setLocks(lks.value);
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

  const filteredDiagnostics = useMemo(() => {
    const items = diag?.diagnostics ?? [];
    const q = diagQuery.trim().toLowerCase();
    if (!q) return items;
    return items.filter((d) =>
      `${d.file ?? ''} ${d.rule ?? ''} ${d.message}`.toLowerCase().includes(q),
    );
  }, [diag, diagQuery]);

  if (!projectRoot) {
    return (
      <StateBanner
        kind="empty"
        title="未选择工作区"
        description="请先在左侧选择工作区以查看插件使用记录、使用来源与代码诊断。"
      />
    );
  }

  return (
    <div className="mx-auto flex max-w-6xl flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="text-lg font-semibold tracking-tight">监控 · 插件用量与代码诊断</h1>
          <p className="text-xs text-[var(--fg-muted)]">
            查看各 AI 客户端插件调用记录与来源分布，按需运行增量代码诊断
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

      {/* Only surface active file locks when locks actually exist (zero noise when 0) */}
      {locks.length > 0 && (
        <Card className="flex flex-wrap items-center justify-between gap-2 border-amber-500/40 bg-amber-500/5 px-4 py-2.5 text-xs">
          <div className="flex flex-wrap items-center gap-2">
            <LockOpen className="h-4 w-4 text-amber-600 dark:text-amber-400" />
            <span className="font-medium">当前有 {locks.length} 个活跃文件锁：</span>
            {locks.slice(0, 3).map((l) => (
              <Badge key={`${l.file}-${l.sessionId}`} tone="warning">
                {l.file} ({l.caller})
              </Badge>
            ))}
          </div>
          <Button variant="outline" size="sm" onClick={() => void handleUnlock(undefined, true)}>
            全部释放
          </Button>
        </Card>
      )}

      {/* Main Hero: Plugin Usage Records & Caller Source Breakdown */}
      <PluginUsagePanel />

      {/* Actionable Code Diagnostics Detail List */}
      <Card className="space-y-3 p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <AlertCircle className="h-4 w-4 text-[var(--fg-muted)]" />
            <h2 className="text-sm font-semibold">代码诊断明细</h2>
            <Badge tone={(diag?.errorCount ?? 0) > 0 ? 'danger' : 'ok'}>
              {diag?.errorCount ?? 0} 错误 · {diag?.warningCount ?? 0} 警告
            </Badge>
            {diag?.engineStatus?.lint && (
              <Badge tone="neutral">Lint: {diag.engineStatus.lint.name}</Badge>
            )}
            {diag?.engineStatus?.typecheck && (
              <Badge tone="neutral">Type: {diag.engineStatus.typecheck.name}</Badge>
            )}
          </div>
          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-[var(--fg-muted)]" />
            <input
              value={diagQuery}
              onChange={(e) => setDiagQuery(e.target.value)}
              placeholder="过滤文件路径或报错…"
              className="h-8 w-52 rounded-md border border-[var(--border)] bg-[var(--bg)] pl-8 pr-2 text-xs"
            />
          </div>
        </div>

        {filteredDiagnostics.length === 0 ? (
          <div className="rounded-md border border-dashed border-[var(--border)] py-6 text-center text-xs text-[var(--fg-muted)]">
            {diag ? '当前没有匹配的诊断问题' : '点击右上角「立即增量诊断」扫描项目代码'}
          </div>
        ) : (
          <div className="max-h-80 overflow-auto rounded-md border border-[var(--border)]">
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
      </Card>
    </div>
  );
}
