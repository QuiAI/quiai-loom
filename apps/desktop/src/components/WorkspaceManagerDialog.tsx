import { useEffect, useState } from 'react';
import {
  Check,
  ChevronDown,
  ChevronRight,
  Edit3,
  FolderGit2,
  FolderPlus,
  Star,
  Trash2,
  X,
} from 'lucide-react';
import { toast } from 'sonner';
import { Badge, Button } from '@/components/ui/primitives';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { useAppStore } from '@/stores/useAppStore';

export function WorkspaceManagerDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const {
    workspaces,
    activeWorkspaceId,
    selectWorkspace,
    addWorkspace,
    renameWorkspace,
    removeWorkspace,
    addWorkspaceFolder,
    removeWorkspaceFolder,
    setPrimaryWorkspaceFolder,
  } = useAppStore();

  const [expandedId, setExpandedId] = useState<string | null>(activeWorkspaceId);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingName, setEditingName] = useState('');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (open) {
      setExpandedId(activeWorkspaceId ?? workspaces[0]?.id ?? null);
      setEditingId(null);
      setConfirmDeleteId(null);
    }
  }, [open, activeWorkspaceId, workspaces]);

  useEffect(() => {
    if (!confirmDeleteId) return;
    const t = window.setTimeout(() => setConfirmDeleteId(null), 3500);
    return () => window.clearTimeout(t);
  }, [confirmDeleteId]);

  const handleAddWorkspace = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const added = await addWorkspace();
      if (added) {
        setExpandedId(added.id);
        toast.success(`已添加并切换到工作区：${added.name}`);
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const handleSaveRename = async (id: string) => {
    if (busy || !editingName.trim()) return;
    setBusy(true);
    try {
      await renameWorkspace(id, editingName.trim());
      toast.success('工作区名称已更新');
      setEditingId(null);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const handleRemoveWorkspace = async (id: string, name: string) => {
    if (busy) return;
    setBusy(true);
    try {
      await removeWorkspace(id);
      toast.success(`已从注册表移除工作区：${name}`);
      setConfirmDeleteId(null);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const handleAddFolder = async (id: string) => {
    if (busy) return;
    setBusy(true);
    try {
      const added = await addWorkspaceFolder(id);
      if (added) {
        toast.success('已挂载成员仓目录');
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const handleRemoveFolder = async (id: string, folder: string) => {
    if (busy) return;
    setBusy(true);
    try {
      await removeWorkspaceFolder(id, folder);
      toast.success('已移除成员仓目录');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const handleSetPrimary = async (id: string, folder: string) => {
    if (busy) return;
    setBusy(true);
    try {
      await setPrimaryWorkspaceFolder(id, folder);
      toast.success('已切换为主目录');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <div className="flex flex-wrap items-center justify-between gap-2 pr-6">
            <div>
              <DialogTitle className="flex items-center gap-2">
                <FolderGit2 className="h-4 w-4 text-[var(--neon)]" />
                工作区与多仓管理
                <Badge tone="neutral">{workspaces.length} 个</Badge>
              </DialogTitle>
              <DialogDescription className="mt-1">
                支持添加新工作区、重命名、移除以及为同一工作区挂载多个平等成员仓目录。
              </DialogDescription>
            </div>
            <Button variant="primary" size="sm" disabled={busy} onClick={() => void handleAddWorkspace()}>
              <FolderPlus className="h-3.5 w-3.5" />
              添加工作区
            </Button>
          </div>
        </DialogHeader>

        <div className="max-h-[56vh] space-y-2 overflow-y-auto pr-1">
          {workspaces.length === 0 ? (
            <div className="rounded-xl border border-dashed border-[var(--border)] py-10 text-center text-xs text-[var(--fg-muted)]">
              当前尚未添加任何工作区，点击右上角「添加工作区」选择本地项目目录即可开始。
            </div>
          ) : (
            workspaces.map((ws) => {
              const isActive = ws.id === activeWorkspaceId;
              const isExpanded = expandedId === ws.id;
              const isEditing = editingId === ws.id;
              const isConfirming = confirmDeleteId === ws.id;

              return (
                <div
                  key={ws.id}
                  className={`rounded-xl border transition ${
                    isActive
                      ? 'border-[var(--neon-border)] bg-[var(--surface)]'
                      : 'border-[var(--border)] bg-[var(--bg)]'
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2.5">
                    <div className="flex min-w-0 flex-1 items-center gap-2">
                      <button
                        type="button"
                        onClick={() => setExpandedId(isExpanded ? null : ws.id)}
                        className="shrink-0 text-[var(--fg-muted)] hover:text-[var(--fg)]"
                        title={isExpanded ? '收起成员仓' : '展开成员仓'}
                      >
                        {isExpanded ? (
                          <ChevronDown className="h-4 w-4" />
                        ) : (
                          <ChevronRight className="h-4 w-4" />
                        )}
                      </button>

                      {isEditing ? (
                        <div className="flex min-w-0 flex-1 items-center gap-1.5">
                          <input
                            autoFocus
                            value={editingName}
                            onChange={(e) => setEditingName(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') void handleSaveRename(ws.id);
                              if (e.key === 'Escape') setEditingId(null);
                            }}
                            className="h-7 min-w-0 flex-1 rounded-md border border-[var(--neon-border)] bg-[var(--bg)] px-2 text-xs outline-none"
                          />
                          <Button
                            variant="primary"
                            size="sm"
                            disabled={busy || !editingName.trim()}
                            onClick={() => void handleSaveRename(ws.id)}
                            className="h-7 px-2"
                          >
                            <Check className="h-3 w-3" />
                          </Button>
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() => setEditingId(null)}
                            className="h-7 px-2"
                          >
                            <X className="h-3 w-3" />
                          </Button>
                        </div>
                      ) : (
                        <div
                          className="min-w-0 flex-1 cursor-pointer"
                          onClick={() => setExpandedId(isExpanded ? null : ws.id)}
                        >
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="truncate text-xs font-semibold">{ws.name}</span>
                            {isActive && <Badge tone="ok">当前</Badge>}
                            <Badge tone="neutral">{ws.folders.length} 个目录</Badge>
                          </div>
                          <div className="mt-0.5 truncate font-mono text-[10px] text-[var(--fg-muted)]">
                            {ws.path}
                          </div>
                        </div>
                      )}
                    </div>

                    {!isEditing && (
                      <div className="flex shrink-0 items-center gap-1">
                        {!isActive && (
                          <Button
                            variant="outline"
                            size="sm"
                            disabled={busy}
                            onClick={() => {
                              selectWorkspace(ws);
                              toast.success(`已切换工作区：${ws.name}`);
                            }}
                            className="h-7 px-2 text-[11px]"
                          >
                            切换
                          </Button>
                        )}
                        <Button
                          variant="ghost"
                          size="sm"
                          disabled={busy}
                          onClick={() => {
                            setEditingId(ws.id);
                            setEditingName(ws.name);
                          }}
                          title="重命名工作区"
                          className="h-7 px-2 text-[11px]"
                        >
                          <Edit3 className="h-3 w-3" />
                        </Button>
                        {isConfirming ? (
                          <Button
                            variant="outline"
                            size="sm"
                            disabled={busy}
                            onClick={() => void handleRemoveWorkspace(ws.id, ws.name)}
                            className="h-7 border-rose-500/50 px-2 text-[11px] text-rose-500 hover:bg-rose-500/10"
                          >
                            确认移除？
                          </Button>
                        ) : (
                          <Button
                            variant="ghost"
                            size="sm"
                            disabled={busy}
                            onClick={() => setConfirmDeleteId(ws.id)}
                            title="从注册表移除工作区"
                            className="h-7 px-2 text-[11px] text-[var(--fg-muted)] hover:text-[var(--danger-fg)]"
                          >
                            <Trash2 className="h-3 w-3" />
                          </Button>
                        )}
                      </div>
                    )}
                  </div>

                  {isExpanded && (
                    <div className="space-y-2 border-t border-[var(--border)] bg-[var(--bg)]/60 px-4 py-3 text-xs">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[11px] font-medium text-[var(--fg-muted)]">
                          关联成员仓目录（多仓平等共享上下文）
                        </span>
                        <Button
                          variant="outline"
                          size="sm"
                          disabled={busy}
                          onClick={() => void handleAddFolder(ws.id)}
                          className="h-7 px-2 text-[11px]"
                        >
                          <FolderPlus className="h-3 w-3" />
                          添加成员仓
                        </Button>
                      </div>

                      <div className="space-y-1.5">
                        {ws.folders.map((folder) => {
                          const isPrimary = folder === ws.path;
                          return (
                            <div
                              key={folder}
                              className="flex items-center justify-between gap-2 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-2.5 py-1.5"
                            >
                              <div className="flex min-w-0 flex-1 items-center gap-1.5">
                                {isPrimary && <Badge tone="ok">主目录</Badge>}
                                <span className="truncate font-mono text-[11px]">{folder}</span>
                              </div>
                              <div className="flex shrink-0 items-center gap-1">
                                {!isPrimary && (
                                  <Button
                                    variant="ghost"
                                    size="sm"
                                    disabled={busy}
                                    onClick={() => void handleSetPrimary(ws.id, folder)}
                                    title="设为主目录"
                                    className="h-6 px-1.5 text-[10px]"
                                  >
                                    <Star className="h-3 w-3" />
                                    设为主
                                  </Button>
                                )}
                                {ws.folders.length > 1 && (
                                  <Button
                                    variant="ghost"
                                    size="sm"
                                    disabled={busy}
                                    onClick={() => void handleRemoveFolder(ws.id, folder)}
                                    title="移除此成员仓"
                                    className="h-6 px-1.5 text-[10px] text-[var(--fg-muted)] hover:text-[var(--danger-fg)]"
                                  >
                                    <Trash2 className="h-3 w-3" />
                                  </Button>
                                )}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>

        <DialogFooter className="flex flex-wrap items-center justify-between gap-2 sm:justify-between">
          <span className="text-[11px] text-[var(--fg-muted)]">
            移除工作区或成员仓仅修改 Loom 注册表，不会删除本地磁盘文件。
          </span>
          <Button variant="outline" size="sm" onClick={() => onOpenChange(false)}>
            完成
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
