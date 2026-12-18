import { useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, Check, Plus, Terminal } from 'lucide-react';
import { toast } from 'sonner';
import { bridge } from '@/bridge/tauri';
import { PluginIcon } from '@/components/PluginIcon';
import { PluginUsagePanel } from '@/components/PluginUsagePanel';
import { TodoComposerModal, type TodoDraft } from '@/components/TodoComposerModal';
import { Badge, Button, Card, StateBanner } from '@/components/ui/primitives';
import { useAppStore } from '@/stores/useAppStore';

export function WorkbenchPage() {
  const { todos, plugins, diagnostics, projectRoot, workspaceName, refreshAll, refreshTodos } = useAppStore();
  const [composeOpen, setComposeOpen] = useState(false);

  const handleLint = async () => {
    if (!projectRoot) return;
    try {
      await bridge.triggerLint(projectRoot);
      toast.success('已触发增量诊断');
      await refreshAll();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    }
  };

  const handleCreateTodo = async (draft: TodoDraft) => {
    if (!projectRoot) throw new Error('请先选择工作区');
    await bridge.createTodo(projectRoot, {
      creationKey: draft.creationKey,
      title: draft.title,
      note: draft.note,
      contentHtml: draft.contentHtml,
      attachments: draft.attachments,
      priority: draft.priority,
    });
    toast.success('已添加到待办队列');
    await refreshTodos();
  };

  const handleToggle = async (id: string, done: boolean, revision?: number) => {
    if (!projectRoot) return;
    try {
      await bridge.toggleTodoStatus(projectRoot, id, !done, revision);
      await refreshTodos();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    }
  };

  const pendingTodos = todos.status === 'ready' ? todos.data.filter((t) => !t.done).slice(0, 5) : [];
  const enabledPlugins = plugins.status === 'ready' ? plugins.data.filter((p) => p.enabled) : [];

  return (
    <div className="mx-auto flex max-w-6xl flex-col gap-4">
      <header className="relative overflow-hidden rounded-2xl border border-[var(--border)] bg-[var(--surface-elevated)] p-5 shadow-[var(--card-shadow)]">
        <div className="pointer-events-none absolute -right-12 -top-12 h-40 w-40 rounded-full bg-[var(--neon-soft)] blur-2xl" />
        <div className="relative flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="inline-flex items-center gap-1.5 rounded-full border border-[var(--neon-border)] bg-[var(--neon-soft)] px-2.5 py-0.5 font-mono text-[10px] font-medium text-[var(--ok-fg)]">
              ACTIVE WORKSPACE
            </div>
            <h1 className="mt-2 text-xl font-semibold tracking-tight">
              {workspaceName || 'Quiteer Loom 工作台'}
            </h1>
            <p className="mt-0.5 font-mono text-[11px] text-[var(--fg-muted)]">
              {projectRoot || '请在左侧选择或添加本地工作区目录'}
            </p>
          </div>
          <div className="flex items-center gap-2">
            <Button variant="outline" size="sm" disabled={!projectRoot} onClick={() => void handleLint()}>
              <Terminal className="h-3.5 w-3.5" />
              立即诊断
            </Button>
            <Button variant="primary" size="sm" disabled={!projectRoot} onClick={() => setComposeOpen(true)}>
              <Plus className="h-3.5 w-3.5" />
              新建待办
            </Button>
          </div>
        </div>
      </header>

      {!projectRoot && (
        <StateBanner kind="empty" message="请先在左侧选择工作区，即可查看插件使用记录、使用来源与项目待办。" />
      )}

      {/* Primary Hero: Plugin Usage Records & Caller Source Breakdown */}
      <PluginUsagePanel compact />

      {/* Secondary Row: Pending Todos + Enabled Plugins */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        <Card className="space-y-3 p-4 lg:col-span-7">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <h2 className="text-sm font-semibold">待办队列</h2>
              <Badge tone="neutral">{pendingTodos.length} 进行中</Badge>
            </div>
            <Link
              to="/todos"
              className="inline-flex items-center gap-1 text-xs text-[var(--fg-muted)] hover:text-[var(--fg)]"
            >
              全部待办 <ArrowRight className="h-3 w-3" />
            </Link>
          </div>
          {todos.status === 'ready' && pendingTodos.length > 0 ? (
            <div className="space-y-1.5">
              {pendingTodos.map((t) => (
                <div
                  key={t.id}
                  className="flex items-center justify-between gap-2 rounded-md border border-[var(--border)] px-3 py-2 text-xs"
                >
                  <div className="flex min-w-0 items-center gap-2">
                    <button
                      type="button"
                      onClick={() => void handleToggle(t.id, t.done, t.revision)}
                      className="flex h-4 w-4 shrink-0 items-center justify-center rounded border border-[var(--border)] hover:border-[var(--fg)]"
                    >
                      {t.done && <Check className="h-3 w-3" />}
                    </button>
                    <span className="truncate font-medium">{t.title}</span>
                  </div>
                  {t.priority === 'high' && <Badge tone="danger">高优先</Badge>}
                </div>
              ))}
            </div>
          ) : (
            <p className="py-4 text-center text-xs text-[var(--fg-muted)]">当前没有待处理事项</p>
          )}
        </Card>

        <Card className="space-y-3 p-4 lg:col-span-5">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <h2 className="text-sm font-semibold">已启用插件</h2>
              {diagnostics.status === 'ready' && (
                <Badge tone={diagnostics.data.errorCount > 0 ? 'danger' : 'ok'}>
                  诊断 {diagnostics.data.errorCount} 错 / {diagnostics.data.warningCount} 警
                </Badge>
              )}
            </div>
            <Link
              to="/tools"
              className="inline-flex items-center gap-1 text-xs text-[var(--fg-muted)] hover:text-[var(--fg)]"
            >
              插件市场 <ArrowRight className="h-3 w-3" />
            </Link>
          </div>
          <div className="flex flex-wrap gap-2">
            <Link
              to="/tools/quiteer-pilot"
              className="inline-flex items-center gap-1.5 rounded-md border border-[var(--border)] bg-[var(--surface)] px-2.5 py-1.5 text-xs hover:border-[var(--fg-muted)]"
            >
              <PluginIcon pluginId="quiteer-pilot" framed={false} className="h-3.5 w-3.5" />
              <span>Quiteer Pilot</span>
            </Link>
            {enabledPlugins.map((p) => (
              <Link
                key={p.id}
                to={`/tools/${encodeURIComponent(p.id)}`}
                className="inline-flex items-center gap-1.5 rounded-md border border-[var(--border)] bg-[var(--surface)] px-2.5 py-1.5 text-xs hover:border-[var(--fg-muted)]"
              >
                <PluginIcon pluginId={p.id} framed={false} className="h-3.5 w-3.5" />
                <span>{p.name}</span>
              </Link>
            ))}
          </div>
        </Card>
      </div>

      <TodoComposerModal open={composeOpen} onClose={() => setComposeOpen(false)} onSubmit={handleCreateTodo} />
    </div>
  );
}
