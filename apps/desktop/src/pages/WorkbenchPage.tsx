import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  ArrowRight,
  Check,
  Power,
  Plus,
  RefreshCw,
  Terminal,
} from 'lucide-react';
import { toast } from 'sonner';
import { monitorBridge, type TelemetryEventItem } from '@/bridge/monitor';
import { pluginsBridge } from '@/bridge/plugins';
import { bridge } from '@/bridge/tauri';
import { PluginIcon } from '@/components/PluginIcon';
import { PluginUsagePanel } from '@/components/PluginUsagePanel';
import { TodoComposerModal, type TodoDraft } from '@/components/TodoComposerModal';
import { Badge, Button, Card, StateBanner } from '@/components/ui/primitives';
import { computePluginRoi } from '@/lib/gateAudit';
import { formatTokens } from '@/lib/telemetryDisplay';
import { useAppStore } from '@/stores/useAppStore';

export function WorkbenchPage() {
  const { todos, plugins, projectRoot, workspaceName, refreshAll, refreshTodos, refreshPlugins } = useAppStore();
  const [composeOpen, setComposeOpen] = useState(false);
  const [events, setEvents] = useState<TelemetryEventItem[]>([]);
  const [loadingEvents, setLoadingEvents] = useState(false);
  const [togglingId, setTogglingId] = useState<string | null>(null);

  const loadUsage = useCallback(async () => {
    if (!projectRoot) {
      setEvents([]);
      return;
    }
    setLoadingEvents(true);
    try {
      const [live, hist] = await Promise.allSettled([
        monitorBridge.queryTelemetry(projectRoot),
        monitorBridge.dbQueryTelemetryHistory(projectRoot, 500),
      ]);
      const byId = new Map<string, TelemetryEventItem>();
      if (hist.status === 'fulfilled') for (const e of hist.value) if (e?.id) byId.set(e.id, e);
      if (live.status === 'fulfilled') for (const e of live.value.events ?? []) if (e?.id) byId.set(e.id, e);
      const merged = Array.from(byId.values()).sort(
        (a, b) => (Date.parse(b.timestamp) || 0) - (Date.parse(a.timestamp) || 0),
      );
      setEvents(merged);
    } finally {
      setLoadingEvents(false);
    }
  }, [projectRoot]);

  useEffect(() => {
    void loadUsage();
  }, [loadUsage]);

  const handleLint = async () => {
    if (!projectRoot) return;
    try {
      await bridge.triggerLint(projectRoot);
      toast.success('已触发增量诊断');
      await refreshAll();
      await loadUsage();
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

  const handleToggleTodo = async (id: string, done: boolean, revision?: number) => {
    if (!projectRoot) return;
    try {
      await bridge.toggleTodoStatus(projectRoot, id, !done, revision);
      await refreshTodos();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    }
  };

  const handleDisablePlugin = async (id: string, name: string) => {
    if (!projectRoot || togglingId) return;
    setTogglingId(id);
    try {
      await pluginsBridge.setEnabled(projectRoot, id, false);
      toast.success(`已关闭插件「${name}」（随时可在插件市场重新开启）`);
      await refreshPlugins();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setTogglingId(null);
    }
  };

  const enabledPlugins = useMemo(
    () => (plugins.status === 'ready' ? plugins.data.filter((p) => p.enabled) : []),
    [plugins],
  );

  // 14-day per-plugin ROI health: real calls, keyword gate hits, tokens saved, MVP vs zombie detection
  const pluginStats = useMemo(
    () => computePluginRoi(enabledPlugins, events),
    [enabledPlugins, events],
  );

  const zombieCount = useMemo(
    () => pluginStats.filter((s) => s.tier === 'zombie').length,
    [pluginStats],
  );
  const pendingTodos = todos.status === 'ready' ? todos.data.filter((t) => !t.done) : [];

  return (
    <div className="mx-auto flex max-w-6xl flex-col gap-4">
      <header className="relative overflow-hidden rounded-2xl border border-[var(--border)] bg-[var(--surface-elevated)] p-5 shadow-[var(--card-shadow)]">
        <div className="pointer-events-none absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-[var(--neon)]/60 to-transparent" />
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
        <StateBanner kind="empty" message="请先在左侧选择工作区，即可查看每个插件的真实产出与调用频率。" />
      )}

      {/* Section 1: Per-Plugin Real Value, Work Done & 1-Click Disable for Idle Plugins */}
      {projectRoot && (
        <Card className="space-y-3 p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-sm font-semibold">已启用插件性价比体检（近 14 天）</h2>
              <Badge tone="neutral">{pluginStats.length} 个已启用</Badge>
              {zombieCount > 0 && <Badge tone="warning">{zombieCount} 个 14 天 0 命中（建议关闭）</Badge>}
            </div>
            <div className="flex items-center gap-2">
              <Link
                to="/tools"
                className="inline-flex items-center gap-1 text-xs text-[var(--fg-muted)] hover:text-[var(--fg)]"
              >
                全部插件 <ArrowRight className="h-3 w-3" />
              </Link>
              <Button variant="outline" size="sm" disabled={loadingEvents} onClick={() => void loadUsage()}>
                <RefreshCw className={`h-3.5 w-3.5 ${loadingEvents ? 'animate-spin' : ''}`} />
              </Button>
            </div>
          </div>

          {pluginStats.length === 0 ? (
            <StateBanner kind="empty" message="当前工作区暂无已启用插件" />
          ) : (
            <div className="grid grid-cols-1 gap-2.5 md:grid-cols-2">
              {pluginStats.map(({ plugin, calls14d, keywordHits14d, tokensSaved14d, pct, relativeAge, topActions, tier }) => {
                const isZombie = tier === 'zombie';
                const isMvp = tier === 'mvp';
                return (
                  <div
                    key={plugin.id}
                    className={`flex flex-col justify-between gap-2.5 rounded-xl border p-3.5 transition ${
                      isZombie
                        ? 'border-dashed border-[var(--border)] bg-[var(--surface)]/50'
                        : isMvp
                          ? 'border-[var(--neon-border)] bg-[var(--surface)] shadow-[var(--card-shadow)]'
                          : 'border-[var(--border)] bg-[var(--surface)] hover:border-[var(--border-strong)]'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <Link
                        to={`/tools/${encodeURIComponent(plugin.id)}`}
                        className="flex min-w-0 flex-1 items-start gap-2.5"
                      >
                        <PluginIcon pluginId={plugin.id} />
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="truncate text-xs font-semibold">{plugin.name}</span>
                            {isMvp && <Badge tone="ok">核心功臣</Badge>}
                            {isZombie ? (
                              <Badge tone="warning">14 天 0 命中 · 建议关闭</Badge>
                            ) : (
                              <Badge tone="neutral">{calls14d} 次调用</Badge>
                            )}
                            {keywordHits14d > 0 && (
                              <Badge tone="neutral">关键词门禁 ×{keywordHits14d}</Badge>
                            )}
                          </div>
                          <p className="mt-0.5 line-clamp-1 text-[11px] text-[var(--fg-muted)]">
                            {plugin.description ?? plugin.id}
                          </p>
                        </div>
                      </Link>
                      <Button
                        variant={isZombie ? 'outline' : 'ghost'}
                        size="sm"
                        disabled={togglingId !== null}
                        onClick={() => void handleDisablePlugin(plugin.id, plugin.name)}
                        title="停用此插件"
                        className="h-7 shrink-0 px-2 text-[11px] text-[var(--fg-muted)] hover:text-[var(--danger-fg)]"
                      >
                        <Power className="h-3 w-3" />
                        关闭
                      </Button>
                    </div>

                    {/* Frequency bar + ROI breakdown */}
                    <div className="space-y-1.5">
                      <div className="h-1.5 w-full overflow-hidden rounded-full bg-[var(--border)]">
                        <div
                          className={`h-full rounded-full transition-all ${isZombie ? 'bg-transparent' : 'bg-[var(--neon)]'}`}
                          style={{ width: `${isZombie ? 0 : Math.max(pct, 6)}%` }}
                        />
                      </div>
                      <div className="flex flex-wrap items-center justify-between gap-1 text-[11px] text-[var(--fg-muted)]">
                        <span className="truncate">
                          {topActions.length > 0
                            ? `主要干活：${topActions.join(' · ')}`
                            : keywordHits14d > 0
                              ? `近 14 天关键词门禁命中 ${keywordHits14d} 次`
                              : '近 14 天暂无调用与门禁命中'}
                        </span>
                        <div className="flex shrink-0 items-center gap-2 font-mono text-[10px]">
                          {tokensSaved14d > 0 && (
                            <span className="text-[var(--ok-fg)]">省 {formatTokens(tokensSaved14d)} tok</span>
                          )}
                          <span>{relativeAge}</span>
                        </div>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </Card>
      )}

      {/* Section 2: Recent Caller & Plugin Activity Feed */}
      <PluginUsagePanel compact />

      {/* Section 3: Pending Todos Quick View */}
      <Card className="space-y-3 p-4">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <h2 className="text-sm font-semibold">进行中待办</h2>
            {(todos.status === 'ready' || todos.status === 'empty') && <Badge tone="neutral">{pendingTodos.length}</Badge>}
          </div>
          <Link
            to="/todos"
            className="inline-flex items-center gap-1 text-xs text-[var(--fg-muted)] hover:text-[var(--fg)]"
          >
            全部待办 <ArrowRight className="h-3 w-3" />
          </Link>
        </div>
        {todos.status === 'error' && <StateBanner kind="error" message={todos.error} />}
        {todos.status === 'loading' && <StateBanner kind="loading" message="加载待办队列…" />}
        {pendingTodos.length > 0 && (
          <div className="grid grid-cols-1 gap-2 md:grid-cols-2">
            {pendingTodos.slice(0, 5).map((t) => (
              <div
                key={t.id}
                className="flex items-center justify-between gap-2 rounded-lg border border-[var(--border)] px-3 py-2 text-xs"
              >
                <div className="flex min-w-0 items-center gap-2">
                  <button
                    type="button"
                    onClick={() => void handleToggleTodo(t.id, t.done, t.revision)}
                    className="flex h-4 w-4 shrink-0 items-center justify-center rounded-full border border-[var(--border-strong)] hover:border-[var(--neon)] cursor-pointer"
                  >
                    {t.done && <Check className="h-3 w-3" />}
                  </button>
                  <span className="truncate font-medium">{t.title}</span>
                </div>
                {t.priority === 'high' && <Badge tone="danger">高优先</Badge>}
              </div>
            ))}
          </div>
        )}
        {(todos.status === 'empty' || (todos.status === 'ready' && !pendingTodos.length)) && (
          <p className="py-3 text-center text-xs text-[var(--fg-muted)]">当前没有待处理事项</p>
        )}
      </Card>

      <TodoComposerModal open={composeOpen} onClose={() => setComposeOpen(false)} onSubmit={handleCreateTodo} />
    </div>
  );
}
