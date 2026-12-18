import { useCallback, useEffect, useMemo, useState } from 'react';
import { Check, ChevronDown, ChevronRight, Edit3, Image as ImageIcon, Plus, RefreshCw, Search, Trash2, X } from 'lucide-react';
import { toast } from 'sonner';
import { bridge } from '@/bridge/tauri';
import type { TodoGroup, TodoItem } from '@/bridge/types';
import { TodoComposerModal, type TodoDraft } from '@/components/TodoComposerModal';
import { Badge, Button, Card, StateBanner } from '@/components/ui/primitives';
import { useAppStore } from '@/stores/useAppStore';

export function TodosPage() {
  const { todos, projectRoot, workspaceName, refreshTodos } = useAppStore();
  const [scope, setScope] = useState<'project' | 'all'>('project');
  const [statusFilter, setStatusFilter] = useState<'all' | 'pending' | 'done'>('all');
  const [query, setQuery] = useState('');

  const [allGroups, setAllGroups] = useState<TodoGroup[]>([]);
  const [loadingAll, setLoadingAll] = useState(false);
  const [allError, setAllError] = useState('');

  const [expandedIds, setExpandedIds] = useState<Record<string, boolean>>({});
  const [composerOpen, setComposerOpen] = useState(false);
  const [editing, setEditing] = useState<{ projectRoot: string; todo: TodoItem } | null>(null);
  const [lightboxSrc, setLightboxSrc] = useState<string | null>(null);

  const loadAllGroups = useCallback(async () => {
    setLoadingAll(true);
    setAllError('');
    try {
      const res = await bridge.queryAllTodos();
      setAllGroups(res.groups);
      if (res.error) setAllError(res.error);
    } catch (err) {
      setAllError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoadingAll(false);
    }
  }, []);

  useEffect(() => {
    if (scope === 'all') void loadAllGroups();
  }, [scope, loadAllGroups]);

  const filterList = useCallback(
    (list: TodoItem[]) => {
      const q = query.trim().toLowerCase();
      return list.filter((t) => {
        if (statusFilter === 'pending' && t.done) return false;
        if (statusFilter === 'done' && !t.done) return false;
        if (!q) return true;
        return `${t.title} ${t.note ?? ''}`.toLowerCase().includes(q);
      });
    },
    [query, statusFilter],
  );

  const projectTodos = useMemo(
    () => (todos.status === 'ready' ? filterList(todos.data) : []),
    [filterList, todos],
  );

  const handleRefresh = async () => {
    if (scope === 'all') await loadAllGroups();
    else await refreshTodos();
  };

  const handleSubmit = async (draft: TodoDraft) => {
    const targetRoot = editing?.projectRoot || projectRoot;
    if (!targetRoot) throw new Error('请先选择工作区');
    if (draft.id) {
      await bridge.editTodo(targetRoot, {
        id: draft.id,
        expectedRevision: draft.expectedRevision,
        title: draft.title,
        note: draft.note,
        contentHtml: draft.contentHtml,
        attachments: draft.attachments,
        keepAttachmentIds: draft.keepAttachmentIds,
        priority: draft.priority,
      });
      toast.success('待办已更新');
    } else {
      await bridge.createTodo(targetRoot, {
        creationKey: draft.creationKey,
        title: draft.title,
        note: draft.note,
        contentHtml: draft.contentHtml,
        attachments: draft.attachments,
        priority: draft.priority,
      });
      toast.success('已新建待办');
    }
    setEditing(null);
    await handleRefresh();
  };

  const handleToggle = async (targetRoot: string, t: TodoItem) => {
    try {
      await bridge.toggleTodoStatus(targetRoot, t.id, !t.done, t.revision);
      await handleRefresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    }
  };

  const handleRemove = async (targetRoot: string, t: TodoItem) => {
    if (!window.confirm(`确认删除待办「${t.title}」？`)) return;
    try {
      await bridge.removeTodo(targetRoot, t.id);
      toast.success('已删除待办');
      await handleRefresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    }
  };

  const toggleExpand = (id: string) =>
    setExpandedIds((prev) => ({ ...prev, [id]: !prev[id] }));

  const renderTodoRow = (targetRoot: string, t: TodoItem) => {
    const hasDetails = Boolean(t.contentHtml || t.note || t.attachments?.length);
    const expanded = Boolean(expandedIds[t.id]);
    return (
      <Card key={`${targetRoot}:${t.id}`} className="space-y-2 p-3.5">
        <div className="flex items-start justify-between gap-2">
          <div className="flex min-w-0 flex-1 items-start gap-2.5">
            <button
              type="button"
              onClick={() => void handleToggle(targetRoot, t)}
              className={`mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded border ${
                t.done
                  ? 'border-[var(--accent)] bg-[var(--accent)] text-[var(--accent-fg)]'
                  : 'border-[var(--border)] bg-[var(--bg)]'
              }`}
              title={t.done ? '标为未完成' : '标为已完成'}
            >
              {t.done && <Check className="h-3 w-3" />}
            </button>

            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => hasDetails && toggleExpand(t.id)}
                  className={`text-left text-sm font-medium ${t.done ? 'line-through text-[var(--fg-muted)]' : ''}`}
                >
                  {t.title}
                </button>
                {t.priority === 'high' && <Badge tone="danger">高优先</Badge>}
                {t.attachments && t.attachments.length > 0 && (
                  <Badge tone="neutral">
                    <ImageIcon className="mr-1 inline h-3 w-3" />
                    {t.attachments.length} 图
                  </Badge>
                )}
              </div>
              {!expanded && t.note && (
                <p className="mt-0.5 line-clamp-1 text-xs text-[var(--fg-muted)]">{t.note}</p>
              )}
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-1">
            {hasDetails && (
              <Button variant="ghost" size="sm" onClick={() => toggleExpand(t.id)} title="展开/收起详情">
                {expanded ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
              </Button>
            )}
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                setEditing({ projectRoot: targetRoot, todo: t });
                setComposerOpen(true);
              }}
              title="编辑"
            >
              <Edit3 className="h-3 w-3" />
            </Button>
            <Button variant="outline" size="sm" onClick={() => void handleRemove(targetRoot, t)} title="删除">
              <Trash2 className="h-3 w-3" />
            </Button>
          </div>
        </div>

        {expanded && hasDetails && (
          <div className="space-y-2 border-t border-[var(--border)] pt-2.5 pl-6">
            {t.contentHtml ? (
              <div
                className="ProseMirror text-xs leading-relaxed text-[var(--fg)]"
                dangerouslySetInnerHTML={{ __html: t.contentHtml }}
              />
            ) : (
              t.note && <p className="whitespace-pre-wrap text-xs text-[var(--fg-muted)]">{t.note}</p>
            )}
            {t.attachments && t.attachments.length > 0 && (
              <div className="flex flex-wrap gap-2 pt-1">
                {t.attachments.map((att) =>
                  att.previewUrl ? (
                    <button
                      key={att.id}
                      type="button"
                      onClick={() => setLightboxSrc(att.previewUrl!)}
                      className="h-20 w-24 overflow-hidden rounded border border-[var(--border)] bg-[var(--surface)] hover:border-[var(--fg-muted)]"
                    >
                      <img
                        src={att.previewUrl}
                        alt={att.name ?? '待办附件'}
                        className="h-full w-full object-cover"
                        loading="lazy"
                      />
                    </button>
                  ) : (
                    <Badge key={att.id} tone="neutral">
                      {att.name ?? '附件'} · 无预览
                    </Badge>
                  ),
                )}
              </div>
            )}
          </div>
        )}
      </Card>
    );
  };

  return (
    <div className="mx-auto flex max-w-5xl flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="text-lg font-semibold tracking-tight">待办队列</h1>
          <p className="text-xs text-[var(--fg-muted)]">
            支持图文富文本、附件截图预览、二次编辑与跨工作区待办汇总
          </p>
        </div>
        <div className="flex items-center gap-2">
          <div className="inline-flex rounded-md border border-[var(--border)] p-0.5 text-xs">
            <button
              type="button"
              onClick={() => setScope('project')}
              className={`rounded px-2.5 py-1 ${scope === 'project' ? 'bg-[var(--accent)] text-[var(--accent-fg)]' : ''}`}
            >
              当前项目
            </button>
            <button
              type="button"
              onClick={() => setScope('all')}
              className={`rounded px-2.5 py-1 ${scope === 'all' ? 'bg-[var(--accent)] text-[var(--accent-fg)]' : ''}`}
            >
              全部工作区
            </button>
          </div>
          <Button
            variant="primary"
            size="sm"
            disabled={!projectRoot}
            onClick={() => {
              setEditing(null);
              setComposerOpen(true);
            }}
          >
            <Plus className="h-3.5 w-3.5" />
            新建待办
          </Button>
          <Button variant="outline" size="sm" onClick={() => void handleRefresh()}>
            <RefreshCw className="h-3.5 w-3.5" />
          </Button>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <div className="relative flex-1 min-w-[200px]">
          <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-[var(--fg-muted)]" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="搜索待办标题或内容…"
            className="h-8 w-full rounded-md border border-[var(--border)] bg-[var(--bg)] pl-8 pr-2 text-xs"
          />
        </div>
        {(['all', 'pending', 'done'] as const).map((st) => (
          <Button
            key={st}
            variant={statusFilter === st ? 'primary' : 'outline'}
            size="sm"
            onClick={() => setStatusFilter(st)}
          >
            {st === 'all' ? '全部' : st === 'pending' ? '待完成' : '已完成'}
          </Button>
        ))}
      </div>

      {scope === 'project' ? (
        <>
          {!projectRoot && <StateBanner kind="empty" message="请先在左侧选择工作区" />}
          {todos.status === 'loading' && <StateBanner kind="loading" message="加载待办队列…" />}
          {todos.status === 'error' && <StateBanner kind="error" message={todos.error} />}
          {todos.status === 'empty' && <StateBanner kind="empty" message="当前工作区暂无待办，点右上角新建一个吧" />}
          {todos.status === 'ready' && (
            <div className="space-y-2">
              {projectTodos.length === 0 ? (
                <StateBanner kind="empty" message="没有符合筛选条件的待办" />
              ) : (
                projectTodos.map((t) => renderTodoRow(projectRoot, t))
              )}
            </div>
          )}
        </>
      ) : (
        <div className="space-y-4">
          {loadingAll && <StateBanner kind="loading" message="正在汇总全部工作区待办…" />}
          {allError && <StateBanner kind="error" message={allError} />}
          {!loadingAll && allGroups.length === 0 && <StateBanner kind="empty" message="暂无跨工作区待办记录" />}
          {allGroups.map((g) => {
            const list = filterList(g.todos);
            if (list.length === 0) return null;
            return (
              <div key={g.projectRoot || g.workspace} className="space-y-2">
                <div className="flex items-center gap-2 text-xs font-semibold text-[var(--fg-muted)]">
                  <span>{g.workspace || workspaceName || g.projectRoot}</span>
                  <Badge tone="neutral">{list.length}</Badge>
                </div>
                {list.map((t) => renderTodoRow(g.projectRoot, t))}
              </div>
            );
          })}
        </div>
      )}

      <TodoComposerModal
        open={composerOpen}
        editingTodo={editing?.todo ?? null}
        onClose={() => {
          setComposerOpen(false);
          setEditing(null);
        }}
        onSubmit={handleSubmit}
      />

      {lightboxSrc && (
        <div
          className="fixed inset-0 z-[70] flex items-center justify-center bg-black/85 p-6"
          onClick={() => setLightboxSrc(null)}
        >
          <button
            type="button"
            className="absolute right-4 top-4 rounded-full bg-white/10 p-2 text-white"
            onClick={() => setLightboxSrc(null)}
          >
            <X className="h-5 w-5" />
          </button>
          <img src={lightboxSrc} alt="待办图片预览" className="max-h-[90vh] max-w-[92vw] rounded-lg shadow-2xl" />
        </div>
      )}
    </div>
  );
}
