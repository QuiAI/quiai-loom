import { readWorkspace } from '@/lib/workspaceReads';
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

export function DevOpsPage({ roots,name }: { roots: string[]; name?: string }) {
  const [confirmSnapshot,setConfirmSnapshot] = useState(false);
  const [failed,setFailed] = useState(false);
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
      const [ports, rows] = await Promise.all([
        opsBridge.scanListeningPorts().catch(()=>null),
        readWorkspace(roots,root=>Promise.allSettled([opsBridge.listGitWorktrees(root),opsBridge.listSafetySnapshots(root)]),new AbortController().signal)
      ]);
      setFailed(!ports || rows.some(row=>!row.data || row.data.some(item=>item.status==='rejected')));
      setPorts(ports ?? []);
      setWorktrees(rows.flatMap(r=>r.data?.[0].status==='fulfilled'?r.data[0].value:[]));
      setSnapshots(rows.flatMap(r=>r.data?.[1].status==='fulfilled'?r.data[1].value:[]));
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, [roots]);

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
    if (!roots.length) {
      toast.error('请先选择工作区');
      return;
    }
    const label = snapshotLabel.trim() || `manual-${new Date().toISOString().slice(0, 16)}`;
    setBusy('snapshot');
    try {
      setConfirmSnapshot(false);
      const results = await readWorkspace(roots, root=>opsBridge.createSafetySnapshot(root,label), new AbortController().signal);
      const failures = results.filter(r=>'error' in r).length;
      if (failures) toast.error(failures+' 项快照创建失败。');
      else toast.success('已创建 '+results.length+' 个安全快照');
      if (results.some(r=>r.data?.untrackedOmitted)) toast.warning('未跟踪文件未包含在快照中。');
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
      {failed && <StateBanner kind="error" message="部分运维数据读取失败。" />}
      <Dialog open={confirmSnapshot} onOpenChange={setConfirmSnapshot}>
        <DialogContent>
          <DialogTitle>创建工作区快照？</DialogTitle>
          <DialogDescription>将为「{name ?? '全部工作区'}」创建快照，仅保存已跟踪文件。</DialogDescription>
          <DialogFooter>
            <Button variant="outline" onClick={()=>setConfirmSnapshot(false)}>取消</Button>
            <Button onClick={()=>void handleCreateSnapshot()}>确认创建</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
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
          {!roots.length ? (
            <p className="text-xs text-[var(--fg-muted)]">请在设置中添加工作区。</p>
          ) : worktrees.length === 0 ? (
            <p className="text-xs text-[var(--fg-muted)]">当前工作区无额外 Worktree。</p>
          ) : (
            <div className="space-y-1.5">
              {worktrees.map((wt,i) => (
                <div
                  key={i}
                  className="flex items-center justify-between gap-2 rounded border border-[var(--border)] px-2.5 py-2 text-xs"
                >
                  <span className="truncate font-mono">工作树 {i+1}</span>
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
              disabled={!roots.length || busy !== null}
              onClick={() => setConfirmSnapshot(true)}
            >
              创建快照
            </Button>
          </div>
          <div className="max-h-48 space-y-1.5 overflow-auto">
            {snapshots.map((s,i) => (
              <div
                key={i}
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