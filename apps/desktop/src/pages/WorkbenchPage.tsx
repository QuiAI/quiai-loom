import { useWorkspaces } from '@/stores/useWorkspaces';
import { pluginDirectory } from '@/lib/pluginDirectories';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  ArrowRight,
  Check,
  Power,
  CircleCheck,
  RefreshCw,
} from 'lucide-react';
import { toast } from 'sonner';
import { monitorBridge, type TelemetryEventItem } from '@/bridge/monitor';
import { pluginsBridge } from '@/bridge/plugins';
import { bridge } from '@/bridge/tauri';
import { SpotlightCard } from '@/components/react-bits/SpotlightCard';
import { WorkbenchOverview } from '@/components/WorkbenchOverview';
import { PluginIcon } from '@/components/PluginIcon';
import { PluginUsagePanel } from '@/components/PluginUsagePanel';
import { TodoComposerModal, type TodoDraft } from '@/components/TodoComposerModal';
import { Badge, Button, Card, StateBanner } from '@/components/ui/primitives';
import { computePluginRoi } from '@/lib/gateAudit';
import { useAppStore } from '@/stores/useAppStore';

export function WorkbenchPage() {
  const { todos, plugins, directories, refreshTodos, refreshPlugins } = useAppStore();
  const [composeOpen, setComposeOpen] = useState(false);
  const { groups } = useWorkspaces(true, true);
  const roots = useMemo(() => [...new Set(groups.flatMap(group => group.service ? [...group.folders, group.service] : group.folders))], [groups]);
  const [events, setEvents] = useState<TelemetryEventItem[]>([]);
  const [loadingEvents, setLoadingEvents] = useState(false);
  const [togglingId, setTogglingId] = useState<string | null>(null);

  const loadUsage = useCallback(async () => {
    if (!roots.length) {
      setEvents([]);
      return;
    }
    setLoadingEvents(true);
    try {
      const batches = await Promise.allSettled(roots.flatMap(root => [
        monitorBridge.queryTelemetry(root).then(report => report.events ?? []),
        monitorBridge.dbQueryTelemetryHistory(root, 500),
      ]));
      const byId = new Map<string, TelemetryEventItem>();
      for (const [index,batch] of batches.entries()) {
        if (batch.status === 'fulfilled') for (const event of batch.value) if (event.id) byId.set(Math.floor(index/2) + ':' + event.id, event);
      }
      const merged = Array.from(byId.values()).sort(
        (a, b) => (Date.parse(b.timestamp) || 0) - (Date.parse(a.timestamp) || 0),
      );
      setEvents(merged);
    } finally {
      setLoadingEvents(false);
    }
  }, [roots]);

  useEffect(() => {
    void loadUsage();
  }, [loadUsage]);

  const handleCreateTodo = async (draft: TodoDraft) => {
    await bridge.createTodo({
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
    try {
      await bridge.toggleTodoStatus(id, !done, revision);
      await refreshTodos();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    }
  };

  const handleDisablePlugin = async (id: string, name: string) => {
    if (togglingId) return;
    setTogglingId(id);
    try {
      await pluginsBridge.setEnabled(pluginDirectory(directories, id), id, false);
      toast.success(`已关闭插件「${name}」（随时可在插件市场重新开启）`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      await refreshPlugins();
      setTogglingId(null);
    }
  };

  const enabledPlugins = useMemo(
    () => (plugins.status === 'ready' ? plugins.data.filter((p) => p.enabled) : []),
    [plugins],
  );

  // 14-day per-plugin ROI health: real calls, keyword gate hits, MVP vs zombie detection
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
      <WorkbenchOverview newTodo={() => setComposeOpen(true)}
        pending={todos.status === 'ready' || todos.status === 'empty' ? pendingTodos.length : undefined}
        enabled={plugins.status === 'ready' || plugins.status === 'empty' ? enabledPlugins.length : undefined} />

      <Card className="space-y-3 p-4">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <h2 className="text-sm font-semibold">待办清单</h2>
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
                    aria-label={`完成待办 ${t.title}`}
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
          <div className="flex items-center justify-center gap-2 rounded-lg border border-dashed border-[var(--border-strong)] py-5 text-xs text-[var(--fg-muted)]">
            <CircleCheck className="size-4 text-[var(--ok-fg)]" />
            当前没有待处理事项
          </div>
        )}
      </Card>

      {roots.length === 0 && enabledPlugins.length > 0 && (
        <section className="space-y-3">
          <h2 className="text-sm font-semibold">已启用插件</h2>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-3">
            {enabledPlugins.map(plugin => (
              <Link key={plugin.id} to={`/tools/${encodeURIComponent(plugin.id)}`} className="rounded-xl">
                <SpotlightCard className="flex items-center gap-3">
                  <PluginIcon pluginId={plugin.id} />
                  <span className="truncate text-[13px] font-medium">{plugin.name}</span>
                  <ArrowRight className="ml-auto size-3.5 shrink-0 text-[var(--fg-muted)]" />
                </SpotlightCard>
              </Link>
            ))}
          </div>
        </section>
      )}
      {roots.length > 0 && (
        <Card className="space-y-3 p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-sm font-semibold">插件调用 · 近 14 天</h2>
              {zombieCount > 0 && <Badge tone="warning">{zombieCount} 个暂无记录</Badge>}
            </div>
            <div className="flex items-center gap-2">
              <Link
                to="/tools"
                className="inline-flex items-center gap-1 text-xs text-[var(--fg-muted)] hover:text-[var(--fg)]"
              >
                全部插件 <ArrowRight className="h-3 w-3" />
              </Link>
              <Button variant="outline" size="sm" aria-label="刷新插件调用记录" disabled={loadingEvents} onClick={() => void loadUsage()}>
                <RefreshCw className={`h-3.5 w-3.5 ${loadingEvents ? 'animate-spin' : ''}`} />
              </Button>
            </div>
          </div>

          {pluginStats.length === 0 ? (
            <StateBanner kind="empty" message="暂无已启用插件" />
          ) : (
            <div className="grid grid-cols-1 gap-2.5 md:grid-cols-2">
              {pluginStats.map(({ plugin, calls14d, keywordHits14d, pct, relativeAge, topActions, tier }) => {
                const isZombie = tier === 'zombie';
                const isMvp = tier === 'mvp';
                return (
                  <SpotlightCard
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
                              <Badge tone="warning">暂无记录</Badge>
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
                            ? `常用动作 · ${topActions.join(' · ')}`
                            : keywordHits14d > 0
                              ? `近 14 天关键词门禁命中 ${keywordHits14d} 次`
                              : '近 14 天未记录调用或关键词命中'}
                        </span>
                        <div className="flex shrink-0 items-center gap-2 font-mono text-[10px]">
                          <span>{relativeAge}</span>
                        </div>
                      </div>
                    </div>
                  </SpotlightCard>
                );
              })}
            </div>
          )}
        </Card>
      )}

      {roots.length > 0 && <PluginUsagePanel compact mergedEvents={events} loading={loadingEvents} load={loadUsage} />}

      <TodoComposerModal open={composeOpen} onClose={() => setComposeOpen(false)} onSubmit={handleCreateTodo} />
    </div>
  );
}
