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
import { formatEventTime, toolDisplayName } from '@/lib/telemetryDisplay';
import { useAppStore } from '@/stores/useAppStore';

/** Map a telemetry event back to the Loom plugin that delivered the work. */
function inferPluginId(ev: TelemetryEventItem): string | null {
  const tool = (ev.tool || '').toLowerCase();
  const detail = `${ev.note ?? ''} ${(ev.files ?? []).join(' ')}`.toLowerCase();
  if (tool.includes('sentry') || detail.includes('sentry')) return 'sentry-observability';
  if (tool.includes('dbhub') || tool.includes('schema') || detail.includes('dbhub')) return 'dbhub';
  if (tool.includes('feishu') || detail.includes('feishu')) return 'quiteer-plugin-feishu-tables';
  if (tool.includes('lanhu') || detail.includes('lanhu')) return 'lanhu-design';
  if (tool === 'pull_source' || tool === 'list_sources' || tool === 'report_back_source') {
    if (detail.includes('feishu')) return 'quiteer-plugin-feishu-tables';
    return 'lanhu-design';
  }
  if (tool === 'trigger_lint') return 'frontend-lint';
  if (tool === 'get_diagnostics' || tool === 'check_ipc_bridge') return 'frontend-typecheck';
  if (tool === 'create_snapshot' || tool === 'list_file_locks' || tool === 'release_file_locks' || tool === 'scan_branch_overlaps') {
    return 'git-safety';
  }
  if (tool.includes('port')) return 'port-radar';
  if (tool.includes('context7')) return 'context7';
  if (tool.includes('graphify') || tool === 'get_repo_map' || tool === 'read_code_skeleton' || tool === 'get_file_impact') {
    return 'graphify';
  }
  if (tool.includes('flutter') || tool.includes('dart')) return 'flutter-dart';
  if (tool.includes('qpilot') || tool.includes('pilot')) return 'quiteer-pilot';
  if (tool.includes('playwright') || tool.includes('verify')) return 'web-electron-verify';
  if (tool === 'get_project_context' || tool === 'config_hot_reload' || tool === 'list_todos' || tool === 'add_todo' || tool === 'update_todo') {
    return 'ai-harness';
  }
  return null;
}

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

  // Per-plugin real activity stats: call count, top actions, last used time, share %
  const pluginStats = useMemo(() => {
    const map = new Map<
      string,
      { count: number; lastAt?: string; actions: Map<string, number>; lastTarget?: string }
    >();
    for (const ev of events) {
      const pid = inferPluginId(ev);
      if (!pid) continue;
      const cur = map.get(pid) ?? { count: 0, actions: new Map<string, number>() };
      cur.count += 1;
      if (!cur.lastAt) {
        cur.lastAt = ev.timestamp;
        cur.lastTarget = ev.note || ev.files?.[0];
      }
      const label = toolDisplayName(ev.tool);
      cur.actions.set(label, (cur.actions.get(label) ?? 0) + 1);
      map.set(pid, cur);
    }
    const maxCount = Math.max(1, ...Array.from(map.values()).map((v) => v.count));
    return enabledPlugins
      .map((p) => {
        const st = map.get(p.id);
        const topActions = st
          ? Array.from(st.actions.entries())
              .sort((a, b) => b[1] - a[1])
              .slice(0, 2)
              .map(([name, c]) => `${name} ×${c}`)
          : [];
        return {
          plugin: p,
          count: st?.count ?? 0,
          pct: Math.round(((st?.count ?? 0) / maxCount) * 100),
          lastAt: st?.lastAt,
          lastTarget: st?.lastTarget,
          topActions,
        };
      })
      .sort((a, b) => b.count - a.count);
  }, [enabledPlugins, events]);

  const idleCount = useMemo(() => pluginStats.filter((s) => s.count === 0).length, [pluginStats]);
  const pendingTodos = todos.status === 'ready' ? todos.data.filter((t) => !t.done).slice(0, 5) : [];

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
              <h2 className="text-sm font-semibold">已启用插件真实产出与取舍</h2>
              <Badge tone="neutral">{pluginStats.length} 个已启用</Badge>
              {idleCount > 0 && <Badge tone="warning">{idleCount} 个近期 0 调用（可考虑关闭）</Badge>}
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
              {pluginStats.map(({ plugin, count, pct, lastAt, topActions }) => {
                const idle = count === 0;
                return (
                  <div
                    key={plugin.id}
                    className={`flex flex-col justify-between gap-2.5 rounded-xl border p-3.5 transition ${
                      idle
                        ? 'border-dashed border-[var(--border)] bg-[var(--surface)]/50'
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
                          <div className="flex items-center gap-1.5">
                            <span className="truncate text-xs font-semibold">{plugin.name}</span>
                            {idle ? (
                              <Badge tone="warning">近期未用</Badge>
                            ) : (
                              <Badge tone="ok">{count} 次调用</Badge>
                            )}
                          </div>
                          <p className="mt-0.5 line-clamp-1 text-[11px] text-[var(--fg-muted)]">
                            {plugin.description ?? plugin.id}
                          </p>
                        </div>
                      </Link>
                      <Button
                        variant={idle ? 'outline' : 'ghost'}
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

                    {/* Frequency bar + concrete work done */}
                    <div className="space-y-1.5">
                      <div className="h-1.5 w-full overflow-hidden rounded-full bg-[var(--border)]">
                        <div
                          className={`h-full rounded-full transition-all ${idle ? 'bg-transparent' : 'bg-[var(--neon)]'}`}
                          style={{ width: `${idle ? 0 : Math.max(pct, 6)}%` }}
                        />
                      </div>
                      <div className="flex flex-wrap items-center justify-between gap-1 text-[11px] text-[var(--fg-muted)]">
                        <span className="truncate">
                          {topActions.length > 0 ? `主要干活：${topActions.join(' · ')}` : '近 500 条调用记录中暂无使用'}
                        </span>
                        {lastAt && <span className="shrink-0 font-mono text-[10px]">最近 {formatEventTime(lastAt)}</span>}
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
            <Badge tone="neutral">{pendingTodos.length}</Badge>
          </div>
          <Link
            to="/todos"
            className="inline-flex items-center gap-1 text-xs text-[var(--fg-muted)] hover:text-[var(--fg)]"
          >
            全部待办 <ArrowRight className="h-3 w-3" />
          </Link>
        </div>
        {todos.status === 'ready' && pendingTodos.length > 0 ? (
          <div className="grid grid-cols-1 gap-2 md:grid-cols-2">
            {pendingTodos.map((t) => (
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
        ) : (
          <p className="py-3 text-center text-xs text-[var(--fg-muted)]">当前没有待处理事项</p>
        )}
      </Card>

      <TodoComposerModal open={composeOpen} onClose={() => setComposeOpen(false)} onSubmit={handleCreateTodo} />
    </div>
  );
}
