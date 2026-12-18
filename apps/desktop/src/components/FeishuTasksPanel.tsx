import { useCallback, useEffect, useState } from 'react';
import { MessageSquarePlus, PlusCircle, RefreshCw } from 'lucide-react';
import { toast } from 'sonner';
import { monitorBridge, type FeishuTaskSummary } from '@/bridge/monitor';
import { bridge } from '@/bridge/tauri';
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

export function FeishuTasksPanel() {
  const { projectRoot, refreshTodos } = useAppStore();
  const [tasks, setTasks] = useState<FeishuTaskSummary[]>([]);
  const [tasklists, setTasklists] = useState<Array<{ guid: string; name: string }>>([]);
  const [selectedList, setSelectedList] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  // Radix Dialog state for Feishu task comment (replaces native window.prompt)
  const [commentTarget, setCommentTarget] = useState<FeishuTaskSummary | null>(null);
  const [commentText, setCommentText] = useState('');
  const [submittingComment, setSubmittingComment] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const data = await monitorBridge.listFeishuTasks(selectedList || undefined);
      setTasks(data.tasks);
      setTasklists(data.tasklists);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, [selectedList]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleImportTodo = async (task: FeishuTaskSummary) => {
    if (!projectRoot) {
      toast.error('请先选择工作区再导入待办');
      return;
    }
    try {
      const note = `来源飞书任务 (${task.guid})${task.url ? `\n${task.url}` : ''}`;
      await bridge.createTodo(projectRoot, {
        creationKey: `feishu-task:${task.guid}`,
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
      setCommentTarget(null);
      setCommentText('');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setSubmittingComment(false);
    }
  };

  return (
    <Card className="space-y-3 p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className="text-sm font-semibold">飞书任务列表</span>
          <Badge tone="neutral">{tasks.length}</Badge>
        </div>
        <div className="flex items-center gap-2">
          {tasklists.length > 0 && (
            <select
              value={selectedList}
              onChange={(e) => setSelectedList(e.target.value)}
              className="h-8 rounded-md border border-[var(--border)] bg-[var(--bg)] px-2 text-xs"
            >
              <option value="">全部清单</option>
              {tasklists.map((tl) => (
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

      {!error && tasks.length === 0 && !loading && (
        <p className="py-3 text-center text-xs text-[var(--fg-muted)]">当前清单暂无飞书任务</p>
      )}

      <div className="space-y-1.5">
        {tasks.map((t) => (
          <div
            key={t.guid}
            className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--border)] px-3 py-2 text-xs transition hover:border-[var(--border-strong)]"
          >
            <div className="min-w-0 flex-1">
              <div className="truncate font-medium">{t.summary}</div>
              {t.due && <div className="text-[11px] text-[var(--fg-muted)]">截止：{t.due}</div>}
            </div>
            <div className="flex items-center gap-1.5">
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
        ))}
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
