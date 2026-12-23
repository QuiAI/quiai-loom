import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Circle,
  Clock,
  ExternalLink,
  FolderKanban,
  Loader2,
  MessageSquare,
  MessageSquarePlus,
  PlusCircle,
  RefreshCw,
  User,
  Users,
} from 'lucide-react';
import { toast } from 'sonner';
import {
  monitorBridge,
  type FeishuTaskDetail,
  type FeishuTaskSummary,
} from '@/bridge/monitor';
import { bridge } from '@/bridge/tauri';
import { Button, Card, StateBanner } from '@/components/ui/primitives';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { stableTodoCreationKey } from '@/lib/utils';
import { useAppStore } from '@/stores/useAppStore';

type StatusTab = 'open' | 'completed';

export function FeishuTasksPanel() {
  const { projectRoot, refreshTodos } = useAppStore();
  const [tasks, setTasks] = useState<FeishuTaskSummary[]>([]);
  const [tasklists, setTasklists] = useState<Array<{ guid: string; name: string }>>([]);
  const [selectedList, setSelectedList] = useState('');
  const [statusTab, setStatusTab] = useState<StatusTab>('open');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  // Expanded cards + on-demand detail cache
  const [expandedGuids, setExpandedGuids] = useState<Record<string, boolean>>({});
  const [detailsMap, setDetailsMap] = useState<Record<string, FeishuTaskDetail>>({});
  const [detailLoading, setDetailLoading] = useState<Record<string, boolean>>({});
  const [detailErrors, setDetailErrors] = useState<Record<string, string>>({});

  // Radix Dialog state for Feishu task comment
  const [commentTarget, setCommentTarget] = useState<FeishuTaskSummary | null>(null);
  const [commentText, setCommentText] = useState('');
  const [submittingComment, setSubmittingComment] = useState(false);

  const fetchTaskDetail = useCallback(async (guid: string, force = false) => {
    if (!force && detailsMap[guid]) return;
    setDetailLoading((prev) => ({ ...prev, [guid]: true }));
    setDetailErrors((prev) => ({ ...prev, [guid]: '' }));
    try {
      const detail = await monitorBridge.showFeishuTask(guid);
      setDetailsMap((prev) => ({ ...prev, [guid]: detail }));
    } catch (err) {
      setDetailErrors((prev) => ({
        ...prev,
        [guid]: err instanceof Error ? err.message : String(err),
      }));
    } finally {
      setDetailLoading((prev) => ({ ...prev, [guid]: false }));
    }
  }, [detailsMap]);

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const listArg = selectedList || undefined;
      const [openRes, doneRes] = await Promise.allSettled([
        monitorBridge.listFeishuTasks(listArg, 'open'),
        monitorBridge.listFeishuTasks(listArg, 'completed'),
      ]);
      if (openRes.status === 'rejected' && doneRes.status === 'rejected') {
        throw openRes.reason;
      }
      const openList = openRes.status === 'fulfilled'
        ? openRes.value.tasks.map((t) => ({ ...t, status: 'open' as const }))
        : [];
      const doneList = doneRes.status === 'fulfilled'
        ? doneRes.value.tasks.map((t) => ({ ...t, status: 'completed' as const }))
        : [];
      const mergedMap = new Map<string, FeishuTaskSummary>();
      for (const item of [...openList, ...doneList]) {
        if (!mergedMap.has(item.guid)) mergedMap.set(item.guid, item);
      }
      const mergedTasks = Array.from(mergedMap.values());
      const mergedTasklists =
        (openRes.status === 'fulfilled' && openRes.value.tasklists.length > 0
          ? openRes.value.tasklists
          : doneRes.status === 'fulfilled'
            ? doneRes.value.tasklists
            : []);

      setTasks(mergedTasks);
      setTasklists(mergedTasklists);
      // Auto-expand first open task so users immediately see detail instead of a blind box
      const firstOpen = openList[0];
      if (firstOpen) {
        setExpandedGuids((prev) => (Object.keys(prev).length === 0 ? { [firstOpen.guid]: true } : prev));
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, [selectedList]);

  useEffect(() => {
    void load();
  }, [load]);

  // Fetch details automatically for any expanded task that hasn't loaded yet
  useEffect(() => {
    for (const [guid, isOpen] of Object.entries(expandedGuids)) {
      if (isOpen && !detailsMap[guid] && !detailLoading[guid] && !detailErrors[guid]) {
        void fetchTaskDetail(guid);
      }
    }
  }, [expandedGuids, detailsMap, detailLoading, detailErrors, fetchTaskDetail]);

  const tasklistNameByGuid = useMemo(() => {
    const map: Record<string, string> = {};
    for (const tl of tasklists) {
      map[tl.guid] = tl.name;
    }
    return map;
  }, [tasklists]);

  const categoryOptions = useMemo(() => {
    if (tasklists.length > 0) return tasklists;
    const seen = new Set<string>();
    for (const t of tasks) {
      for (const name of t.tasklists) {
        if (name) seen.add(name);
      }
    }
    return Array.from(seen).map((name) => ({ guid: name, name }));
  }, [tasklists, tasks]);

  const openTasks = useMemo(() => tasks.filter((t) => t.status !== 'completed'), [tasks]);
  const completedTasks = useMemo(() => tasks.filter((t) => t.status === 'completed'), [tasks]);
  const visibleTasks = statusTab === 'open' ? openTasks : completedTasks;

  const toggleExpand = (guid: string) => {
    setExpandedGuids((prev) => {
      const next = !prev[guid];
      return { ...prev, [guid]: next };
    });
  };

  const handleImportTodo = async (task: FeishuTaskSummary) => {
    if (!projectRoot) {
      toast.error('请先选择工作区再导入待办');
      return;
    }
    try {
      const detail = detailsMap[task.guid];
      const parts = [
        `来源飞书任务 (${task.taskId || task.guid})`,
        detail?.creatorName ? `创建人：${detail.creatorName}` : '',
        detail?.description ? `\n${detail.description}` : '',
        detail?.url || task.url ? `\n${detail?.url || task.url}` : '',
      ].filter(Boolean);
      const note = parts.join('\n');
      await bridge.createTodo(projectRoot, {
        creationKey: await stableTodoCreationKey(`feishu-task:${task.guid}`),
        title: task.summary,
        note,
        contentHtml: `<p>${note.replace(/\n/g, '<br/>')}</p>`,
        priority: 'normal',
      });
      toast.success(`已导入到待办：${task.summary}`);
      await refreshTodos();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    }
  };

  const handleSubmitComment = async () => {
    if (!commentTarget || !commentText.trim() || submittingComment) return;
    setSubmittingComment(true);
    try {
      await monitorBridge.commentFeishuTask(commentTarget.guid, commentText.trim());
      toast.success('评论已同步到飞书任务');
      const targetGuid = commentTarget.guid;
      setCommentTarget(null);
      setCommentText('');
      setExpandedGuids((prev) => ({ ...prev, [targetGuid]: true }));
      void fetchTaskDetail(targetGuid, true);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setSubmittingComment(false);
    }
  };

  return (
    <Card className="space-y-3 p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-sm font-semibold">飞书任务</span>
          <div className="inline-flex rounded-lg border border-[var(--border)] bg-[var(--bg)] p-0.5 text-xs">
            <button
              type="button"
              onClick={() => setStatusTab('open')}
              className={`rounded-md px-2.5 py-1 font-medium transition ${
                statusTab === 'open'
                  ? 'bg-[var(--surface-hover)] text-[var(--fg)] shadow-xs'
                  : 'text-[var(--fg-muted)] hover:text-[var(--fg)]'
              }`}
            >
              进行中 ({openTasks.length})
            </button>
            <button
              type="button"
              onClick={() => setStatusTab('completed')}
              className={`rounded-md px-2.5 py-1 font-medium transition ${
                statusTab === 'completed'
                  ? 'bg-[var(--surface-hover)] text-[var(--fg)] shadow-xs'
                  : 'text-[var(--fg-muted)] hover:text-[var(--fg)]'
              }`}
            >
              已完成 ({completedTasks.length})
            </button>
          </div>
        </div>

        <div className="flex items-center gap-2">
          {categoryOptions.length > 0 && (
            <select
              value={selectedList}
              onChange={(e) => setSelectedList(e.target.value)}
              className="h-8 rounded-md border border-[var(--border)] bg-[var(--bg)] px-2 text-xs"
            >
              <option value="">全部分类清单</option>
              {categoryOptions.map((tl) => (
                <option key={tl.guid} value={tl.guid}>
                  {tl.name}
                </option>
              ))}
            </select>
          )}
          <Button variant="outline" size="sm" onClick={() => void load()} disabled={loading}>
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            刷新任务
          </Button>
        </div>
      </div>

      {error && <StateBanner kind="error" title="无法读取飞书任务" description={error} />}

      {!error && visibleTasks.length === 0 && !loading && (
        <p className="py-4 text-center text-xs text-[var(--fg-muted)]">
          {statusTab === 'open' ? '当前分类下暂无进行中的飞书任务' : '当前分类下暂无已完成的飞书任务'}
        </p>
      )}

      <div className="space-y-2">
        {visibleTasks.map((t) => {
          const isCompleted = t.status === 'completed';
          const isExpanded = Boolean(expandedGuids[t.guid]);
          const detail = detailsMap[t.guid];
          const isLoadingDetail = Boolean(detailLoading[t.guid]);
          const detailErr = detailErrors[t.guid];
          const categoryBadges = t.tasklists.map((id) => tasklistNameByGuid[id] || id);

          return (
            <div
              key={t.guid}
              className={`rounded-lg border transition ${
                isExpanded
                  ? 'border-[var(--border-strong)] bg-[var(--surface)]'
                  : 'border-[var(--border)] bg-[var(--bg)] hover:border-[var(--border-strong)]'
              }`}
            >
              <div
                className="flex cursor-pointer flex-wrap items-center justify-between gap-2 px-3 py-2.5 text-xs"
                onClick={() => toggleExpand(t.guid)}
              >
                <div className="flex min-w-0 flex-1 items-start gap-2">
                  <span className="mt-0.5 shrink-0 text-[var(--fg-muted)]">
                    {isExpanded ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
                  </span>
                  <span className="mt-0.5 shrink-0">
                    {isCompleted ? (
                      <CheckCircle2 className="h-3.5 w-3.5 text-emerald-500" />
                    ) : (
                      <Circle className="h-3.5 w-3.5 text-[var(--neon)]" />
                    )}
                  </span>
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className={`font-medium leading-snug ${isCompleted ? 'line-through text-[var(--fg-muted)]' : ''}`}>
                      {t.summary}
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-[var(--fg-muted)]">
                      {categoryBadges.length > 0 ? (
                        categoryBadges.map((cat) => (
                          <span
                            key={cat}
                            className="inline-flex items-center gap-1 rounded bg-[var(--surface-hover)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--fg)]"
                          >
                            <FolderKanban className="h-2.5 w-2.5 opacity-70" />
                            {cat}
                          </span>
                        ))
                      ) : (
                        <span className="inline-flex items-center gap-1 rounded bg-[var(--surface-hover)] px-1.5 py-0.5 text-[10px] text-[var(--fg-muted)]">
                          未分类
                        </span>
                      )}
                      {detail?.creatorName && (
                        <span className="inline-flex items-center gap-1">
                          <User className="h-2.5 w-2.5" />
                          {detail.creatorName}
                        </span>
                      )}
                      {t.due && (
                        <span className="inline-flex items-center gap-1">
                          <Clock className="h-2.5 w-2.5" />
                          截止 {t.due}
                        </span>
                      )}
                      {isCompleted && t.completedAt && (
                        <span>完成于 {t.completedAt}</span>
                      )}
                    </div>
                  </div>
                </div>

                <div className="flex shrink-0 items-center gap-1.5" onClick={(e) => e.stopPropagation()}>
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => {
                      setCommentTarget(t);
                      setCommentText('');
                    }}
                  >
                    <MessageSquarePlus className="h-3 w-3" />
                    评论
                  </Button>
                  <Button variant="outline" size="sm" onClick={() => void handleImportTodo(t)}>
                    <PlusCircle className="h-3 w-3" />
                    转待办
                  </Button>
                </div>
              </div>

              {isExpanded && (
                <div className="space-y-2.5 border-t border-[var(--border)] bg-[var(--bg)]/60 px-4 py-3 text-xs">
                  {isLoadingDetail && (
                    <div className="flex items-center gap-2 text-[var(--fg-muted)]">
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      正在加载任务详情、创建人与评论…
                    </div>
                  )}

                  {detailErr && (
                    <div className="flex items-center justify-between gap-2 rounded-md border border-red-500/30 bg-red-500/5 px-2.5 py-1.5 text-[11px] text-red-400">
                      <span>详情加载失败：{detailErr}</span>
                      <Button variant="outline" size="sm" onClick={() => void fetchTaskDetail(t.guid, true)}>
                        重试
                      </Button>
                    </div>
                  )}

                  {detail && (
                    <>
                      <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-[11px] text-[var(--fg-muted)]">
                        <span className="inline-flex items-center gap-1">
                          <User className="h-3 w-3" />
                          创建人：<strong className="font-medium text-[var(--fg)]">{detail.creatorName || '未知'}</strong>
                        </span>
                        {detail.assignees.length > 0 && (
                          <span className="inline-flex items-center gap-1">
                            <Users className="h-3 w-3" />
                            负责人：<strong className="font-medium text-[var(--fg)]">{detail.assignees.join('、')}</strong>
                          </span>
                        )}
                        {detail.taskId && <span className="font-mono opacity-75">#{detail.taskId}</span>}
                        {(detail.url || t.url) && (
                          <a
                            href={detail.url || t.url}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center gap-1 text-[var(--neon)] hover:underline"
                          >
                            <ExternalLink className="h-3 w-3" />
                            在飞书打开
                          </a>
                        )}
                      </div>

                      {detail.description ? (
                        <div className="whitespace-pre-wrap rounded-md border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-xs leading-relaxed text-[var(--fg)]">
                          {detail.description}
                        </div>
                      ) : (
                        <div className="text-[11px] italic text-[var(--fg-muted)]">该任务暂无详细描述</div>
                      )}

                      {detail.comments.length > 0 && (
                        <div className="space-y-1.5 pt-1">
                          <div className="flex items-center gap-1.5 text-[11px] font-medium text-[var(--fg-muted)]">
                            <MessageSquare className="h-3 w-3" />
                            评论 ({detail.comments.length})
                          </div>
                          <div className="space-y-1.5">
                            {detail.comments.map((c) => (
                              <div
                                key={c.id}
                                className="rounded-md border border-[var(--border)] bg-[var(--surface)] px-2.5 py-1.5 text-[11px]"
                              >
                                <div className="mb-0.5 flex items-center justify-between gap-2 text-[10px] text-[var(--fg-muted)]">
                                  <span className="font-medium text-[var(--fg)]">{c.creatorName || c.creatorId || '飞书成员'}</span>
                                  {c.createdAt && <span>{c.createdAt}</span>}
                                </div>
                                <div className="whitespace-pre-wrap leading-relaxed text-[var(--fg)]">{c.content}</div>
                              </div>
                            ))}
                          </div>
                        </div>
                      )}
                    </>
                  )}
                </div>
              )}
            </div>
          );
        })}
      </div>

      <Dialog open={Boolean(commentTarget)} onOpenChange={(next) => !next && !submittingComment && setCommentTarget(null)}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>追加飞书任务评论</DialogTitle>
            <DialogDescription className="truncate">{commentTarget?.summary}</DialogDescription>
          </DialogHeader>
          <textarea
            autoFocus
            rows={4}
            value={commentText}
            onChange={(e) => setCommentText(e.target.value)}
            placeholder="输入评论内容，确认后将直接同步到飞书任务…"
            className="w-full rounded-md border border-[var(--border)] bg-[var(--bg)] p-2.5 text-xs outline-none focus:border-[var(--neon-border)]"
          />
          <DialogFooter>
            <Button variant="outline" size="sm" disabled={submittingComment} onClick={() => setCommentTarget(null)}>
              取消
            </Button>
            <Button
              variant="primary"
              size="sm"
              disabled={submittingComment || !commentText.trim()}
              onClick={() => void handleSubmitComment()}
            >
              {submittingComment ? '发送中…' : '发送评论'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Card>
  );
}
