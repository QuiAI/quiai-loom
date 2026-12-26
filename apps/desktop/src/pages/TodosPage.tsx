import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  Copy,
  Edit3,
  Flame,
  ImagePlus,
  Plus,
  RefreshCw,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import { toast } from 'sonner';
import { bridge } from '@/bridge/tauri';
import type { TodoItem } from '@/bridge/types';
import { TodoComposerModal, type TodoDraft } from '@/components/TodoComposerModal';
import { Badge, Button, Card, StateBanner } from '@/components/ui/primitives';
import { newTodoCreationKey } from '@/lib/utils';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { useAppStore } from '@/stores/useAppStore';

export function TodosPage() {
  const { todos, refreshTodos } = useAppStore();
  const [statusFilter, setStatusFilter] = useState<'all' | 'pending' | 'done'>('pending');
  useEffect(() => {
    const sync = () => void refreshTodos();
    sync();
    window.addEventListener('focus', sync);
    return () => window.removeEventListener('focus', sync);
  }, [refreshTodos]);

  const [query, setQuery] = useState('');

  // Quick 1-line inline composer (Enter to create instantly)
  const [quickTitle, setQuickTitle] = useState('');
  const [quickHigh, setQuickHigh] = useState(false);
  const [quickSaving, setQuickSaving] = useState(false);

  const quickKey = useRef<{ title: string; high: boolean; key: string } | null>(null);

  const [expandedIds, setExpandedIds] = useState<Record<string, boolean>>({});
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [composerOpen, setComposerOpen] = useState(false);
  const [editing, setEditing] = useState<TodoItem | null>(null);
  const [lightboxSrc, setLightboxSrc] = useState<string | null>(null);

  useEffect(() => {
    if (!lightboxSrc) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        setLightboxSrc(null);
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [lightboxSrc]);

  const filterList = useCallback(
    (list: TodoItem[]) => {
      const q = query.trim().toLowerCase();
      return list
        .filter((t) => {
          if (statusFilter === 'pending' && t.done) return false;
          if (statusFilter === 'done' && !t.done) return false;
          if (!q) return true;
          return `${t.title} ${t.note ?? ''}`.toLowerCase().includes(q);
        })
        .sort((a, b) => {
          if (a.done !== b.done) return a.done ? 1 : -1;
          if ((a.priority === 'high') !== (b.priority === 'high')) return a.priority === 'high' ? -1 : 1;
          return 0;
        });
    },
    [query, statusFilter],
  );

  const visibleTodos = useMemo(() => todos.status === 'ready' ? filterList(todos.data) : [], [filterList, todos]);
  const counts = useMemo(() => {
    const items = todos.status === 'ready' ? todos.data : todos.status === 'empty' ? [] : null;
    if (!items) return null;
    const done = items.filter(t => t.done).length;
    return { pending: items.length - done, done, total: items.length };
  }, [todos]);

  const handleQuickCreate = async () => {
    const clean = quickTitle.trim();
    const high = quickHigh;
    if (!clean || quickSaving) return;
    setQuickSaving(true);
    try {
      const cached = quickKey.current;
      const creationKey = cached && cached.title === clean && cached.high === high
        ? cached.key
        : newTodoCreationKey();
      quickKey.current = { title: clean, high, key: creationKey };
      await bridge.createTodo({
        creationKey,
        title: clean,
        note: '',
        contentHtml: '',
        priority: high ? 'high' : 'normal',
      });
      quickKey.current = null;
      setQuickTitle('');
      setQuickHigh(false);
      toast.success('已速记到待办');
      await refreshTodos();
    } catch (err) {
      // Keep the key so a retry is idempotent; editing the title generates a fresh one.
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setQuickSaving(false);
    }
  };

  const handleSubmit = async (draft: TodoDraft) => {
    if (draft.id) {
      await bridge.editTodo({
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
      await bridge.createTodo({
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
    await refreshTodos();
  };

  const handleToggle = async (t: TodoItem) => {
    try {
      await bridge.toggleTodoStatus(t.id, !t.done, t.revision);
      await refreshTodos();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    }
  };

  const handleRemove = async (t: TodoItem) => {
    try {
      await bridge.removeTodo(t.id);
      setConfirmDeleteId(null);
      toast.success('已删除待办');
      await refreshTodos();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    }
  };

  const handleCopyForAi = async (t: TodoItem) => {
    const lines = [`待办：${t.title}`];
    if (t.note) lines.push(t.note);
    if (t.attachments?.length) {
      lines.push('附件截图：');
      for (const a of t.attachments) {
        if (a.previewPath || a.path) lines.push(`- ${a.previewPath || a.path}`);
      }
    }
    await navigator.clipboard.writeText(lines.join('\n'));
    toast.success('已复制待办内容（可直接发给 AI）');
  };

  const toggleExpand = (id: string) =>
    setExpandedIds((prev) => ({ ...prev, [id]: !prev[id] }));

  const renderTodoCard = (t: TodoItem) => {
    const hasDetails = Boolean(t.contentHtml || t.note || t.attachments?.length);
    const expanded = Boolean(expandedIds[t.id]);
    const isHigh = t.priority === 'high';
    const firstImg = t.attachments?.find((a) => Boolean(a.previewUrl));
    const confirmingDelete = confirmDeleteId === t.id;

    return (
      <div
        key={t.id}
        onClick={() => hasDetails && toggleExpand(t.id)}
        style={{ backgroundImage: 'var(--card-bg)' }}
        className={`group relative overflow-hidden rounded-xl border transition-all duration-150 ${
          hasDetails ? 'cursor-pointer' : ''
        } ${
          t.done
            ? 'border-[var(--border)] opacity-60 hover:opacity-85'
            : expanded
              ? 'border-[var(--neon-border)] shadow-[var(--card-shadow)]'
              : 'border-[var(--border)] shadow-[var(--card-shadow)] hover:border-[var(--border-strong)]'
        }`}
      >
        {/* High-priority left accent stripe */}
        {isHigh && !t.done && (
          <span className="absolute bottom-0 left-0 top-0 w-[3px] bg-gradient-to-b from-rose-500 to-amber-500" />
        )}

        <div className="flex items-start justify-between gap-3 px-4 py-3">
          <div className="flex min-w-0 flex-1 items-start gap-3">
            {/* Circular Things-3 style check button */}
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                void handleToggle(t);
              }}
              className={`mt-0.5 flex h-[18px] w-[18px] shrink-0 items-center justify-center rounded-full border transition-all cursor-pointer ${
                t.done
                  ? 'border-[var(--neon)] bg-[var(--neon)] text-[#041c13]'
                  : isHigh
                    ? 'border-rose-400/70 bg-[var(--bg)] hover:border-rose-500'
                    : 'border-[var(--border-strong)] bg-[var(--bg)] hover:border-[var(--neon)]'
              }`}
              title={t.done ? '标为未完成' : '标为已完成'}
            >
              {t.done && <Check className="h-3 w-3 stroke-[3]" />}
            </button>

            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <span
                  className={`text-[13.5px] font-medium leading-snug ${
                    t.done ? 'line-through text-[var(--fg-muted)]' : 'text-[var(--fg)]'
                  }`}
                >
                  {t.title}
                </span>
                {isHigh && !t.done && <Badge tone="danger">高优先</Badge>}
                {t.source && <Badge tone="neutral">{t.source}</Badge>}
              </div>

              {!expanded && t.note && (
                <p className="mt-1 line-clamp-1 text-xs text-[var(--fg-muted)]">{t.note}</p>
              )}
            </div>
          </div>

          {/* Right side: inline thumbnail preview + hover-reveal clean actions */}
          <div className="flex shrink-0 items-center gap-2" onClick={(e) => e.stopPropagation()}>
            {!expanded && firstImg?.previewUrl && (
              <button
                type="button"
                onClick={() => setLightboxSrc(firstImg.previewUrl!)}
                className="relative h-9 w-11 overflow-hidden rounded-md border border-[var(--border)] bg-[var(--surface)] transition hover:scale-105 cursor-zoom-in"
                title="点击查看大图"
              >
                <img src={firstImg.previewUrl} alt={firstImg.name ?? '附图'} className="h-full w-full object-cover" />
                {(t.attachments?.length ?? 0) > 1 && (
                  <span className="absolute bottom-0 right-0 rounded-tl bg-black/75 px-1 text-[9px] font-medium text-white">
                    +{t.attachments!.length - 1}
                  </span>
                )}
              </button>
            )}

            <div className="flex items-center gap-1 opacity-0 transition-opacity duration-150 group-hover:opacity-100 focus-within:opacity-100">
              <Button
                variant="ghost"
                size="icon"
                className="h-7 w-7"
                onClick={() => void handleCopyForAi(t)}
                title="复制给 AI"
              >
                <Copy className="h-3.5 w-3.5" />
              </Button>
              <Button
                variant="ghost"
                size="icon"
                className="h-7 w-7"
                onClick={() => {
                  setEditing(t);
                  setComposerOpen(true);
                }}
                title="编辑待办"
              >
                <Edit3 className="h-3.5 w-3.5" />
              </Button>
              {confirmingDelete ? (
                <Button
                  variant="destructive"
                  size="sm"
                  className="h-7 px-2 text-[11px]"
                  onClick={() => void handleRemove(t)}
                >
                  确认删
                </Button>
              ) : (
                <Button
                  variant="ghost"
                  size="icon"
                  className="h-7 w-7 hover:text-[var(--danger-fg)]"
                  onClick={() => {
                    setConfirmDeleteId(t.id);
                    window.setTimeout(() => setConfirmDeleteId((cur) => (cur === t.id ? null : cur)), 3000);
                  }}
                  title="删除"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </Button>
              )}
            </div>
          </div>
        </div>

        {/* Expanded Rich Details + Full Image Strip */}
        {expanded && hasDetails && (
          <div
            className="space-y-2.5 border-t border-[var(--border)] bg-[var(--surface)]/50 px-4 py-3 pl-11"
            onClick={(e) => e.stopPropagation()}
          >
            {t.contentHtml ? (
              <div
                className="ProseMirror text-xs leading-relaxed text-[var(--fg)]"
                dangerouslySetInnerHTML={{ __html: t.contentHtml }}
              />
            ) : (
              t.note && <p className="whitespace-pre-wrap text-xs leading-relaxed text-[var(--fg-muted)]">{t.note}</p>
            )}
            {t.attachments && t.attachments.length > 0 && (
              <div className="flex flex-wrap gap-2 pt-1">
                {t.attachments.map((att) =>
                  att.previewUrl ? (
                    <button
                      key={att.id}
                      type="button"
                      onClick={() => setLightboxSrc(att.previewUrl!)}
                      className="h-24 w-32 overflow-hidden rounded-lg border border-[var(--border)] bg-[var(--bg)] transition hover:border-[var(--neon-border)] cursor-zoom-in"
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
      </div>
    );
  };

  return (
    <div className="mx-auto flex max-w-5xl flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="text-lg font-semibold tracking-tight">待办队列</h1>
          <p className="text-xs text-[var(--fg-muted)]">
            与 Agent 共享待办，按回车快速保存。
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button variant="outline" size="icon" onClick={() => void refreshTodos()} title="刷新">
            <RefreshCw className="h-3.5 w-3.5" />
          </Button>
        </div>
      </div>

      {/* Inline 1-Line Quick Add Bar + Rich Image Composer Trigger */}
      <Card className="flex flex-wrap items-center gap-2 p-2.5">
        <Plus className="ml-1.5 h-4 w-4 shrink-0 text-[var(--fg-muted)]" />
        <input
          value={quickTitle}
          disabled={quickSaving}
          onChange={(e) => setQuickTitle(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              void handleQuickCreate();
            }
          }}
          placeholder="快速记一条待办，按 Enter 直接保存…"
          className="h-8 min-w-[200px] flex-1 bg-transparent text-xs outline-none placeholder:text-[var(--fg-muted)]"
        />
        <Button
          variant={quickHigh ? 'destructive' : 'ghost'}
          size="sm"
          onClick={() => setQuickHigh((v) => !v)}
          title="标记高优先级"
        >
          <Flame className="h-3.5 w-3.5" />
          高优
        </Button>
        {quickTitle.trim() && (
          <Button variant="primary" size="sm" disabled={quickSaving} onClick={() => void handleQuickCreate()}>
            {quickSaving ? '保存中…' : '保存'}
          </Button>
        )}
        <div className="h-4 w-px bg-[var(--border)]" />
        <Button
          variant="outline"
          size="sm"
          onClick={() => {
            setEditing(null);
            setComposerOpen(true);
          }}
        >
          <ImagePlus className="h-3.5 w-3.5" />
          图文新建
        </Button>
      </Card>

      {/* Search + Status Filter Pills */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="relative flex-1 min-w-[200px] max-w-sm">
          <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-[var(--fg-muted)]" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="搜索待办标题或内容…"
            className="h-8 w-full rounded-lg border border-[var(--border)] bg-[var(--surface-elevated)] pl-8 pr-2 text-xs outline-none focus:border-[var(--neon-border)]"
          />
        </div>
        <Tabs value={statusFilter} onValueChange={(v) => setStatusFilter(v as 'all' | 'pending' | 'done')}>
          <TabsList>
            <TabsTrigger value="pending">待完成{counts && ` (${counts.pending})`}</TabsTrigger>
            <TabsTrigger value="done">已完成{counts && ` (${counts.done})`}</TabsTrigger>
            <TabsTrigger value="all">全部{counts && ` (${counts.total})`}</TabsTrigger>
          </TabsList>
        </Tabs>
      </div>

      {/* Todo Cards List */}
      {todos.status === 'loading' && <StateBanner kind="loading" message="加载待办队列…" />}
      {todos.status === 'error' && <StateBanner kind="error" message={todos.error} />}
      {todos.status === 'empty' && <StateBanner kind="empty" message="暂无待办，在上方敲回车即可速记" />}
      {todos.status === 'ready' && (
        <div className="space-y-2">
          {visibleTodos.length === 0 ? (
            <StateBanner kind="empty" message="当前筛选下没有待办" />
          ) : (
            visibleTodos.map((t) => renderTodoCard(t))
          )}
        </div>
      )}

      <TodoComposerModal
        open={composerOpen}
        editingTodo={editing}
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
            className="absolute right-4 top-4 flex items-center gap-1.5 rounded-full bg-white/10 px-3 py-1.5 text-xs text-white hover:bg-white/20"
            onClick={() => setLightboxSrc(null)}
            title="按 Esc 关闭预览"
          >
            <span className="font-mono text-[10px] opacity-80">ESC</span>
            <X className="h-4 w-4" />
          </button>
          <img
            src={lightboxSrc}
            alt="待办图片预览"
            className="max-h-[90vh] max-w-[92vw] rounded-lg shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          />
        </div>
      )}
    </div>
  );
}
