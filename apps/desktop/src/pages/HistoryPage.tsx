import { useCallback, useEffect, useState } from 'react';
import { Download, FolderOpen, RefreshCw, RotateCcw, Search, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import {
  historyBridge,
  type HistoryListResult,
  type OperationEntry,
  type RestorePreviewResult,
} from '@/bridge/history';
import { Badge, Button, Card, StateBanner } from '@/components/ui/primitives';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { useAppStore } from '@/stores/useAppStore';

const STATUS_LABELS: Record<string, string> = {
  success: '成功',
  failed: '失败',
  pending: '执行中',
  interrupted: '结果待核对',
};

const STATUS_TONE: Record<string, 'success' | 'danger' | 'warning' | 'neutral'> = {
  success: 'success',
  failed: 'danger',
  pending: 'neutral',
  interrupted: 'warning',
};

export function HistoryPage() {
  const { projectRoot, plugins } = useAppStore();
  const [search, setSearch] = useState('');
  const [scope, setScope] = useState<'all' | 'project'>('all');
  const [pluginFilter, setPluginFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState('all');
  const [page, setPage] = useState(0);

  const [rows, setRows] = useState<OperationEntry[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(false);
  const [acting, setActing] = useState(false);
  const [confirmRemoveRow, setConfirmRemoveRow] = useState<OperationEntry | null>(null);
  const [error, setError] = useState('');
  const [exportedPath, setExportedPath] = useState('');

  const [pendingRestore, setPendingRestore] = useState<{
    row: OperationEntry;
    preview: RestorePreviewResult;
  } | null>(null);

  const load = useCallback(
    async (targetPage = page) => {
      setLoading(true);
      setError('');
      try {
        const res = await historyBridge.request<HistoryListResult>({
          action: 'list',
          project: scope === 'project' ? projectRoot : '',
          pluginId: pluginFilter === 'all' ? undefined : pluginFilter,
          status: statusFilter === 'all' ? '' : statusFilter,
          search: search.trim(),
          page: targetPage,
        });
        setRows(res.items ?? []);
        setTotal(res.total ?? 0);
        setPage(res.page ?? targetPage);
        if (res.unreadable?.length) {
          setError(`部分历史记录无法读取：${res.unreadable.join('、')}`);
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
      } finally {
        setLoading(false);
      }
    },
    [projectRoot, page, pluginFilter, scope, search, statusFilter],
  );

  useEffect(() => {
    const timer = window.setTimeout(() => void load(0), 160);
    return () => window.clearTimeout(timer);
  }, [search, scope, pluginFilter, statusFilter, projectRoot]);

  const handleRequestRestore = async (row: OperationEntry) => {
    setActing(true);
    try {
      const preview = await historyBridge.request<RestorePreviewResult>({
        action: 'preview',
        id: row.id,
      });
      setPendingRestore({ row, preview });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setActing(false);
    }
  };

  const handleConfirmRestore = async () => {
    if (!pendingRestore) return;
    setActing(true);
    try {
      const res = await historyBridge.request<{ restored?: boolean }>({
        action: 'restore',
        id: pendingRestore.row.id,
        token: pendingRestore.preview.token,
        confirmed: true,
      });
      toast.success(res.restored ? '已回滚数据并保存新的操作记录' : '数据已处于所选状态');
      setPendingRestore(null);
      await load();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setActing(false);
    }
  };

  const handleRemove = (row: OperationEntry) => {
    setConfirmRemoveRow(row);
  };

  const confirmRemoveHistory = async () => {
    if (!confirmRemoveRow) return;
    setActing(true);
    try {
      await historyBridge.request({ action: 'remove', id: confirmRemoveRow.id, confirmed: true });
      toast.success('已清理操作记录');
      setConfirmRemoveRow(null);
      await load();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setActing(false);
    }
  };

  const handleExport = async () => {
    setActing(true);
    try {
      const res = await historyBridge.request<{ path: string; count: number }>({
        action: 'export-file',
        project: scope === 'project' ? projectRoot : '',
        pluginId: pluginFilter === 'all' ? undefined : pluginFilter,
        status: statusFilter === 'all' ? '' : statusFilter,
        search: search.trim(),
      });
      setExportedPath(res.path);
      toast.success(`已导出 ${res.count} 条操作记录`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setActing(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="text-lg font-semibold tracking-tight">操作历史与一键回滚</h1>
          <p className="text-xs text-[var(--fg-muted)]">
            审计本地配置、飞书表格与插件变更，支持冲突检测与一键回滚
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button variant="outline" size="sm" disabled={acting || loading} onClick={() => void handleExport()}>
            <Download className="h-3.5 w-3.5" />
            导出记录
          </Button>
          <Button variant="outline" size="sm" disabled={acting} onClick={() => void load()}>
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            刷新
          </Button>
        </div>
      </div>

      <Card className="flex flex-wrap items-center gap-2 p-3">
        <div className="relative flex-1 min-w-[180px]">
          <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-[var(--fg-muted)]" />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="搜索操作、目标对象或编号…"
            className="h-8 w-full rounded-md border border-[var(--border)] bg-transparent pl-8 pr-2 text-xs"
          />
        </div>
        <select
          value={scope}
          onChange={(e) => setScope(e.target.value as 'all' | 'project')}
          className="h-8 rounded-md border border-[var(--border)] bg-transparent px-2 text-xs"
        >
          <option value="all">全部工作区</option>
          {projectRoot && <option value="project">当前项目</option>}
        </select>
        <select
          value={pluginFilter}
          onChange={(e) => setPluginFilter(e.target.value)}
          className="h-8 rounded-md border border-[var(--border)] bg-transparent px-2 text-xs"
        >
          <option value="all">全部插件</option>
          {plugins.status === 'ready' &&
            plugins.data.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
        </select>
        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          className="h-8 rounded-md border border-[var(--border)] bg-transparent px-2 text-xs"
        >
          <option value="all">全部结果</option>
          {Object.entries(STATUS_LABELS).map(([k, label]) => (
            <option key={k} value={k}>
              {label}
            </option>
          ))}
        </select>
      </Card>

      {exportedPath && (
        <div className="flex items-center justify-between rounded-md border border-[var(--border)] bg-[var(--surface)]/50 px-3 py-2 text-xs">
          <span className="truncate">导出文件：{exportedPath}</span>
          <Button variant="outline" size="sm" onClick={() => void historyBridge.revealExport(exportedPath)}>
            <FolderOpen className="h-3.5 w-3.5" />
            在文件夹中显示
          </Button>
        </div>
      )}

      {pendingRestore && (
        <Card className="space-y-2 border-amber-500/60 bg-amber-500/5 p-4">
          <div className="text-sm font-semibold">
            {pendingRestore.preview.kind === 'feishu' ? '确认恢复飞书原表？' : '确认回滚到此次操作之前？'}
          </div>
          <p className="text-xs text-[var(--fg-muted)]">
            {pendingRestore.row.action} · 涉及 {pendingRestore.preview.targets.slice(0, 4).join('、')}
            {pendingRestore.preview.description ? `。${pendingRestore.preview.description}` : ''}
            {pendingRestore.preview.conflicts > 0
              ? `（注意：其中 ${pendingRestore.preview.conflicts} 项已有后续修改，回滚将覆盖它们。）`
              : ''}
          </p>
          <div className="flex justify-end gap-2">
            <Button variant="outline" size="sm" onClick={() => setPendingRestore(null)}>
              取消
            </Button>
            <Button variant="primary" size="sm" disabled={acting} onClick={() => void handleConfirmRestore()}>
              <RotateCcw className="h-3.5 w-3.5" />
              确认回滚
            </Button>
          </div>
        </Card>
      )}

      {error && <StateBanner kind="error" title="操作记录提示" description={error} />}

      {rows.length === 0 && !loading ? (
        <StateBanner kind="empty" title="没有符合条件的操作记录" description="尝试清空筛选条件或执行一次工具操作。" />
      ) : (
        <div className="space-y-2">
          {rows.map((row) => (
            <Card key={row.id} className="flex flex-wrap items-center justify-between gap-3 p-3.5">
              <div className="min-w-0 space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <Badge tone={STATUS_TONE[row.status] ?? 'neutral'}>{STATUS_LABELS[row.status] ?? row.status}</Badge>
                  <span className="text-sm font-medium">{row.action}</span>
                  <span className="text-[11px] text-[var(--fg-muted)]">
                    {new Date(row.at).toLocaleString()}
                  </span>
                </div>
                <div className="truncate text-xs text-[var(--fg-muted)]">
                  对象：{row.target || '—'} · 发起方：{row.caller || 'desktop'}
                  {row.reason ? ` · ${row.reason}` : ''}
                </div>
              </div>
              <div className="flex items-center gap-1.5">
                {row.restorable && (
                  <Button variant="outline" size="sm" disabled={acting} onClick={() => void handleRequestRestore(row)}>
                    <RotateCcw className="h-3.5 w-3.5" />
                    一键回滚
                  </Button>
                )}
                <Button variant="outline" size="sm" disabled={acting} onClick={() => void handleRemove(row)}>
                  <Trash2 className="h-3.5 w-3.5" />
                </Button>
              </div>
            </Card>
          ))}
        </div>
      )}

      {total > rows.length && (
        <div className="flex items-center justify-between pt-2 text-xs text-[var(--fg-muted)]">
          <span>共 {total} 条记录</span>
          <div className="flex gap-2">
            <Button variant="outline" size="sm" disabled={page <= 0 || loading} onClick={() => void load(page - 1)}>
              上一页
            </Button>
            <Button variant="outline" size="sm" disabled={loading} onClick={() => void load(page + 1)}>
              下一页
            </Button>
          </div>
        </div>
      )}
    
      <Dialog open={Boolean(confirmRemoveRow)} onOpenChange={(next) => !next && !acting && setConfirmRemoveRow(null)}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle>确认清理操作记录</DialogTitle>
            <DialogDescription>
              将永久删除「{confirmRemoveRow?.action}」的历史记录及对应的回滚快照。
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" size="sm" disabled={acting} onClick={() => setConfirmRemoveRow(null)}>
              取消
            </Button>
            <Button variant="destructive" size="sm" disabled={acting} onClick={() => void confirmRemoveHistory()}>
              {acting ? '清理中…' : '确认清理'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}