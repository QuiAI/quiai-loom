import { Link } from 'react-router-dom';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Camera, GitBranch, Network, RefreshCw, Search, Skull } from 'lucide-react';
import { toast } from 'sonner';
import {
  opsBridge,
  type GitWorktreeEntry,
  type ListeningPortEntry,
  type SafetySnapshotEntry,
} from '@/bridge/ops';
import { Badge, Button, Card, StateBanner } from '@/components/ui/primitives';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { usePluginDirectory } from '@/stores/useAppStore';

export function DevOpsPage() {
  const projectRoot = usePluginDirectory('git-safety');
  const [ports, setPorts] = useState<ListeningPortEntry[]>([]);
  const [worktrees, setWorktrees] = useState<GitWorktreeEntry[]>([]);
  const [snapshots, setSnapshots] = useState<SafetySnapshotEntry[]>([]);
  const [portQuery, setPortQuery] = useState('');
  const [snapshotLabel, setSnapshotLabel] = useState('');
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [confirmKill, setConfirmKill] = useState<ListeningPortEntry | null>(null);

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const [pList, wtList, snapList] = await Promise.all([
        opsBridge.scanListeningPorts(),
        projectRoot ? opsBridge.listGitWorktrees(projectRoot) : Promise.resolve([]),
        projectRoot ? opsBridge.listSafetySnapshots(projectRoot) : Promise.resolve([]),
      ]);
      setPorts(pList);
      setWorktrees(wtList);
      setSnapshots(snapList);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, [projectRoot]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const filteredPorts = useMemo(() => {
    const q = portQuery.trim().toLowerCase();
    if (!q) return ports;
    return ports.filter(
      (p) =>
        String(p.port).includes(q) ||
        String(p.pid).includes(q) ||
        p.command.toLowerCase().includes(q) ||
        p.address.toLowerCase().includes(q),
    );
  }, [ports, portQuery]);

  const handleKill = (entry: ListeningPortEntry) => {
    setConfirmKill(entry);
  };

  const confirmKillProcess = async () => {
    if (!confirmKill) return;
    const entry = confirmKill;
    setBusy(`kill:${entry.pid}`);
    try {
      await opsBridge.killProcess(entry.pid);
      toast.success(`已结束 PID ${entry.pid}`);
      setConfirmKill(null);
      await loadAll();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(null);
    }
  };

  const handleCreateSnapshot = async () => {
    if (!projectRoot) {
      toast.error('请先在插件详情页配置目录');
      return;
    }
    const label = snapshotLabel.trim() || `manual-${new Date().toISOString().slice(0, 16)}`;
    setBusy('snapshot');
    try {
      const snap = await opsBridge.createSafetySnapshot(projectRoot, label);
      toast.success(`已创建安全快照 ${snap.sha}`);
      setSnapshotLabel('');
      await loadAll();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="text-lg font-semibold tracking-tight">运行运维 · 端口 / Worktree / 安全快照</h1>
          <p className="text-xs text-[var(--fg-muted)]">
            一键排查占用端口的残留开发进程、查看 Git Worktree 并行分支并创建重构前安全快照
          </p>
        </div>
        <Button variant="outline" size="sm" onClick={() => void loadAll()} disabled={loading}>
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
          刷新
        </Button>
      </div>

      <Card className="space-y-3 p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-sm font-semibold">
            <Network className="h-4 w-4 text-[var(--fg-muted)]" />
            本机监听端口 ({filteredPorts.length})
          </div>
          <div className="relative">
            <Search className="pointer-events-none absolute left-2 top-2 h-3.5 w-3.5 text-[var(--fg-muted)]" />
            <input
              value={portQuery}
              onChange={(e) => setPortQuery(e.target.value)}
              placeholder="过滤端口 / PID / 进程名"
              className="h-8 w-52 rounded-md border border-[var(--border)] bg-transparent pl-7 pr-2 text-xs"
            />
          </div>
        </div>

        {filteredPorts.length === 0 ? (
          <StateBanner kind="empty" title="未检测到匹配的监听端口" description="点击刷新重新扫描本机活跃端口。" />
        ) : (
          <div className="max-h-72 overflow-auto rounded-md border border-[var(--border)]">
            <table className="w-full border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-[var(--border)] bg-[var(--surface)]/50">
                  <th className="px-3 py-2 font-medium">端口</th>
                  <th className="px-3 py-2 font-medium">PID</th>
                  <th className="px-3 py-2 font-medium">地址</th>
                  <th className="px-3 py-2 font-medium">进程</th>
                  <th className="w-24 px-3 py-2 font-medium">操作</th>
                </tr>
              </thead>
              <tbody>
                {filteredPorts.map((p) => (
                  <tr key={`${p.pid}-${p.port}-${p.address}`} className="border-b border-[var(--border)] last:border-0">
                    <td className="px-3 py-1.5 font-mono font-medium">{p.port}</td>
                    <td className="px-3 py-1.5 font-mono text-[var(--fg-muted)]">{p.pid}</td>
                    <td className="px-3 py-1.5 font-mono text-[var(--fg-muted)]">{p.address}</td>
                    <td className="max-w-[260px] truncate px-3 py-1.5">{p.command}</td>
                    <td className="px-3 py-1.5">
                      <Button
                        variant="outline"
                        size="sm"
                        disabled={busy !== null}
                        onClick={() => void handleKill(p)}
                      >
                        <Skull className="h-3 w-3" />
                        结束
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <Card className="space-y-3 p-4">
          <div className="flex items-center gap-2 text-sm font-semibold">
            <GitBranch className="h-4 w-4 text-[var(--fg-muted)]" />
            Git Worktree ({worktrees.length})
          </div>
          {!projectRoot ? (
            <p className="text-xs text-[var(--fg-muted)]">请在<Link to="/tools/git-safety" className="underline"> Git 安全插件详情 </Link>配置目录后查看 Worktree。</p>
          ) : worktrees.length === 0 ? (
            <p className="text-xs text-[var(--fg-muted)]">当前仓库无额外 Worktree。</p>
          ) : (
            <div className="space-y-1.5">
              {worktrees.map((wt) => (
                <div
                  key={wt.path}
                  className="flex items-center justify-between gap-2 rounded border border-[var(--border)] px-2.5 py-2 text-xs"
                >
                  <span className="truncate font-mono">{wt.path}</span>
                  <Badge tone="neutral">{wt.branch}</Badge>
                </div>
              ))}
            </div>
          )}
        </Card>

        <Card className="space-y-3 p-4">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-sm font-semibold">
              <Camera className="h-4 w-4 text-[var(--fg-muted)]" />
              重构安全快照 ({snapshots.length})
            </div>
          </div>
          <div className="flex gap-2">
            <input
              value={snapshotLabel}
              onChange={(e) => setSnapshotLabel(e.target.value)}
              placeholder="快照备注（如 before-react-parity）"
              className="h-8 flex-1 rounded-md border border-[var(--border)] bg-transparent px-2.5 text-xs"
            />
            <Button
              variant="primary"
              size="sm"
              disabled={!projectRoot || busy !== null}
              onClick={() => void handleCreateSnapshot()}
            >
              创建快照
            </Button>
          </div>
          <div className="max-h-48 space-y-1.5 overflow-auto">
            {snapshots.map((s) => (
              <div
                key={s.refName}
                className="flex items-center justify-between gap-2 rounded border border-[var(--border)] px-2.5 py-1.5 text-xs"
              >
                <span className="truncate font-medium">{s.label || s.refName}</span>
                <Badge tone="neutral">{s.sha.slice(0, 7)}</Badge>
              </div>
            ))}
          </div>
        </Card>
      </div>
    
      <Dialog open={Boolean(confirmKill)} onOpenChange={(next) => !next && !busy && setConfirmKill(null)}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle>确认结束监听进程</DialogTitle>
            <DialogDescription>
              将结束进程 {confirmKill?.command}（PID {confirmKill?.pid}，端口 {confirmKill?.port}）。
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" size="sm" disabled={busy !== null} onClick={() => setConfirmKill(null)}>
              取消
            </Button>
            <Button variant="destructive" size="sm" disabled={busy !== null} onClick={() => void confirmKillProcess()}>
              {busy ? '处理中…' : '确认结束'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}