import { lazy, Suspense, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { Check, ExternalLink, Play, Plus, RefreshCw, Square, Terminal, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { bridge } from '@/bridge/tauri';
import { SourceDialog } from '@/components/SourceDialog';
import { HarnessPanel } from '@/components/HarnessPanel';
import type { TodoDraft } from '@/components/TodoComposerModal';
import { Badge, Button, Card, StateBanner } from '@/components/ui/primitives';
import { useAppStore } from '@/stores/useAppStore';

const TodoComposerModal = lazy(async () => ({
  default: (await import('@/components/TodoComposerModal')).TodoComposerModal,
}));

function requireCurrentWorkspace(root: string) {
  if (!root || useAppStore.getState().projectRoot !== root) {
    throw new Error('工作区已切换，请返回打开此表单的工作区后再提交。');
  }
}

export function WorkbenchPage() {
  const { todos, plugins, diagnostics, projectRoot, refreshAll, refreshTodos } = useAppStore();
  const [composeOpen, setComposeOpen] = useState(false);
  const [composeRoot, setComposeRoot] = useState('');

  const handleTriggerLint = async () => {
    try {
      requireCurrentWorkspace(projectRoot);
      await bridge.triggerLint(projectRoot);
      toast.success('已触发诊断检查');
      await refreshAll();
    } catch (err) {
      toast.error(`触发诊断失败：${err instanceof Error ? err.message : String(err)}`);
    }
  };

  const handleCreateTodo = async (payload: TodoDraft) => {
    requireCurrentWorkspace(composeRoot);
    await bridge.createTodo(composeRoot, payload);
    toast.success('已添加到待办队列');
    if (useAppStore.getState().projectRoot === composeRoot) await refreshTodos();
    setComposeRoot('');
  };

  const handleToggleTodo = async (id: string, done: boolean, revision?: number) => {
    try {
      requireCurrentWorkspace(projectRoot);
      await bridge.toggleTodoStatus(projectRoot, id, !done, revision);
      if (useAppStore.getState().projectRoot === projectRoot) await refreshTodos();
    } catch (err) {
      toast.error(`更新待办状态失败：${err instanceof Error ? err.message : String(err)}`);
    }
  };

  const handleDeleteTodo = async (id: string) => {
    if (!window.confirm(`从当前工作区删除待办 ${id}？`)) return;
    try {
      requireCurrentWorkspace(projectRoot);
      await bridge.removeTodo(projectRoot, id);
      toast.success(`已删除 ${id}`);
      if (useAppStore.getState().projectRoot === projectRoot) await refreshTodos();
    } catch (err) {
      toast.error(`删除待办失败：${err instanceof Error ? err.message : String(err)}`);
    }
  };

  return (
    <div className="mx-auto flex max-w-5xl flex-col gap-5">
      <header className="flex items-center justify-between">
        <div>
          <h1 className="text-lg font-semibold tracking-tight">工作台</h1>
          <p className="text-xs text-[var(--fg-muted)]">待办队列置顶 + 工具网格（100% 真实状态，empty ≠ error）</p>
        </div>
        <div className="flex items-center gap-2">
          <Button variant="outline" disabled={!projectRoot} onClick={() => void handleTriggerLint()}>
            <Terminal className="h-3.5 w-3.5" />
            <span>立即诊断</span>
          </Button>
          <Button disabled={!projectRoot} onClick={() => { setComposeRoot(composeRoot || projectRoot); setComposeOpen(true); }}>
            <Plus className="h-3.5 w-3.5" />
            <span>新建待办</span>
          </Button>
        </div>
      </header>

      <Card className="flex flex-col gap-3">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-medium">待办队列</h2>
          {todos.status === 'ready' && <Badge tone="ok">{todos.data.length} 项</Badge>}
          {todos.status === 'empty' && <Badge>0 项</Badge>}
          {todos.status === 'error' && <Badge tone="danger">读取失败</Badge>}
        </div>
        {todos.status === 'loading' && <StateBanner kind="loading" message="正在读取待办队列..." />}
        {todos.status === 'empty' && <StateBanner kind="empty" message={todos.message ?? '当前无待办'} />}
        {todos.status === 'error' && <StateBanner kind="error" message={`待办读取失败：${todos.error}`} />}
        {todos.status === 'ready' && (
          <ul className="divide-y divide-[var(--border)] text-xs">
            {todos.data.slice(0, 10).map((t) => (
              <li key={t.id} className="flex items-center justify-between gap-2 py-2">
                <button
                  disabled={t.revision === undefined} onClick={() => void handleToggleTodo(t.id, t.done, t.revision)}
                  className="flex min-w-0 flex-1 items-center gap-2 text-left cursor-pointer"
                >
                  <span
                    className={`flex h-4 w-4 shrink-0 items-center justify-center rounded border ${
                      t.done ? 'border-[var(--ok-fg)] text-[var(--ok-fg)]' : 'border-[var(--border)]'
                    }`}
                  >
                    {t.done && <Check className="h-3 w-3" />}
                  </span>
                  <span className={t.done ? 'truncate line-through text-[var(--fg-muted)]' : 'truncate'}>
                    {t.title}
                  </span>
                </button>
                <div className="flex shrink-0 items-center gap-1.5">
                  <Badge>{t.id}</Badge>
                  <Button
                    variant="ghost"
                    className="h-6 w-6 p-0"
                    onClick={() => void handleDeleteTodo(t.id)}
                    title="删除"
                  >
                    <Trash2 className="h-3 w-3" />
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </Card>

      <Card className="flex flex-col gap-2">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-medium">诊断状态</h2>
          {diagnostics.status === 'ready' && (
            <Badge tone={diagnostics.data.errorCount > 0 ? 'danger' : 'ok'}>
              错误 {diagnostics.data.errorCount} · 警告 {diagnostics.data.warningCount}
            </Badge>
          )}
        </div>
        {diagnostics.status === 'loading' && <StateBanner kind="loading" message="读取诊断..." />}
        {diagnostics.status === 'error' && <StateBanner kind="error" message={`诊断读取失败：${diagnostics.error}`} />}
        {diagnostics.status === 'ready' && (
          <pre className="max-h-36 overflow-auto rounded bg-[var(--bg)] p-2.5 text-[11px] text-[var(--fg-muted)]">
            {diagnostics.data.compactText || '本次响应未附诊断明细'}
          </pre>
        )}
      </Card>

      <section className="grid grid-cols-1 gap-3 md:grid-cols-3">
        <Link to="/tools/quiteer-pilot" aria-label="Quiteer Pilot (qpilot)">
          <Card className="h-full transition-colors hover:border-[var(--fg-muted)]">
            <div className="flex items-center justify-between">
              <span className="text-sm font-medium">Quiteer Pilot</span>
              <Badge>集成说明</Badge>
            </div>
            <p className="mt-1.5 text-xs text-[var(--fg-muted)]">
              纯 Rust 原生 CDP 验收引擎（qpilot v0.4.0+ · #260）
            </p>
          </Card>
        </Link>
        {plugins.status === 'ready' &&
          plugins.data.map((p) => (
            <Link key={p.id} to={`/tools/${p.id}`}>
              <Card className="h-full transition-colors hover:border-[var(--fg-muted)]">
                <div className="flex items-center justify-between">
                  <span className="text-sm font-medium">{p.name}</span>
                  <Badge tone={p.enabled ? 'ok' : 'neutral'}>{p.enabled === undefined ? '未读取状态' : p.enabled ? '已启用' : '已停用'}</Badge>
                </div>
                <p className="mt-1.5 text-xs text-[var(--fg-muted)]">{p.description ?? p.id}</p>
              </Card>
            </Link>
          ))}
        {plugins.status === 'error' && <StateBanner kind="error" message={`插件读取失败：${plugins.error}`} />}
      </section>

      {(composeOpen || composeRoot) && (
        <Suspense fallback={<StateBanner kind="loading" message="正在加载编辑器…" />}>
          <TodoComposerModal open={composeOpen} onClose={() => setComposeOpen(false)} onSubmit={handleCreateTodo} />
        </Suspense>
      )}
    </div>
  );
}

export function TodosPage() {
  const { todos, feishuTasks, projectRoot, refreshTodos, refreshFeishuTasks } = useAppStore();
  const [filter, setFilter] = useState<'all' | 'open' | 'done'>('all');
  const [composeOpen, setComposeOpen] = useState(false);
  const [composeRoot, setComposeRoot] = useState('');

  const visible =
    todos.status === 'ready'
      ? todos.data.filter((t) => (filter === 'all' ? true : filter === 'done' ? t.done : !t.done))
      : [];

  return (
    <div className="mx-auto flex max-w-5xl flex-col gap-5">
      <div className="flex items-center justify-between">
        <h1 className="text-lg font-semibold">待办</h1>
        <div className="flex items-center gap-2">
          {(['all', 'open', 'done'] as const).map((k) => (
            <Button
              key={k}
              variant={filter === k ? 'default' : 'outline'}
              onClick={() => setFilter(k)}
            >
              {k === 'all' ? '全部' : k === 'open' ? '待完成' : '已完成'}
            </Button>
          ))}
          <Button disabled={!projectRoot} onClick={() => { setComposeRoot(composeRoot || projectRoot); setComposeOpen(true); }}>
            <Plus className="h-3.5 w-3.5" />
            <span>新建</span>
          </Button>
        </div>
      </div>

      {todos.status === 'loading' && <StateBanner kind="loading" message="加载待办..." />}
      {todos.status === 'empty' && <StateBanner kind="empty" message="当前没有待办事项" />}
      {todos.status === 'error' && <StateBanner kind="error" message={`读取待办失败：${todos.error}`} />}
      {todos.status === 'ready' && (
        <Card>
          {visible.length === 0 ? (
            <StateBanner kind="empty" message="当前筛选条件下无待办" />
          ) : (
            <ul className="divide-y divide-[var(--border)] text-xs">
              {visible.map((t) => (
                <li key={t.id} className="flex items-center justify-between gap-2 py-2.5">
                  <button
                    disabled={t.revision === undefined}
                    onClick={async () => {
                      try {
                        requireCurrentWorkspace(projectRoot);
                        await bridge.toggleTodoStatus(projectRoot, t.id, !t.done, t.revision);
                        if (useAppStore.getState().projectRoot === projectRoot) await refreshTodos();
                      } catch (err) {
                        toast.error(err instanceof Error ? err.message : String(err));
                      }
                    }}
                    className="flex min-w-0 flex-1 items-center gap-2 text-left cursor-pointer"
                  >
                    <span
                      className={`flex h-4 w-4 shrink-0 items-center justify-center rounded border ${
                        t.done ? 'border-[var(--ok-fg)] text-[var(--ok-fg)]' : 'border-[var(--border)]'
                      }`}
                    >
                      {t.done && <Check className="h-3 w-3" />}
                    </span>
                    <span className={t.done ? 'line-through text-[var(--fg-muted)]' : ''}>{t.title}</span>
                  </button>
                  <div className="flex items-center gap-1.5">
                    {t.priority && <Badge>{t.priority}</Badge>}
                    <Badge>{t.id}</Badge>
                    <Button
                      variant="ghost"
                      className="h-6 w-6 p-0"
                      onClick={async () => {
                        if (!window.confirm(`从当前工作区删除待办 ${t.id}？`)) return;
                        try {
                          requireCurrentWorkspace(projectRoot);
                          await bridge.removeTodo(projectRoot, t.id);
                          if (useAppStore.getState().projectRoot === projectRoot) await refreshTodos();
                        } catch (err) {
                          toast.error(err instanceof Error ? err.message : String(err));
                        }
                      }}
                    >
                      <Trash2 className="h-3 w-3" />
                    </Button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </Card>
      )}

      <Card className="flex flex-col gap-3">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-medium">飞书任务（按需读取）</h2>
          <Button variant="outline" onClick={() => void refreshFeishuTasks()}>
            <RefreshCw className="h-3.5 w-3.5" />
            <span>拉取飞书任务</span>
          </Button>
        </div>
        {feishuTasks.status === 'idle' && <StateBanner kind="empty" message="点击「拉取飞书任务」按需同步" />}
        {feishuTasks.status === 'loading' && <StateBanner kind="loading" message="拉取中..." />}
        {feishuTasks.status === 'empty' && <StateBanner kind="empty" message={feishuTasks.message ?? '无飞书任务'} />}
        {feishuTasks.status === 'error' && <StateBanner kind="error" message={`飞书任务读取失败：${feishuTasks.error}`} />}
        {feishuTasks.status === 'ready' && (
          <ul className="divide-y divide-[var(--border)] text-xs">
            {feishuTasks.data.map((f) => (
              <li key={f.guid} className="flex items-center justify-between py-2">
                <span className={f.completed ? 'line-through text-[var(--fg-muted)]' : ''}>{f.summary}</span>
                <Badge tone={f.completed ? 'ok' : 'neutral'}>{f.completed ? '已完成' : '进行中'}</Badge>
              </li>
            ))}
          </ul>
        )}
      </Card>

      {(composeOpen || composeRoot) && (
        <Suspense fallback={<StateBanner kind="loading" message="正在加载编辑器…" />}>
          <TodoComposerModal
            open={composeOpen}
            onClose={() => setComposeOpen(false)}
            onSubmit={async (payload) => {
              requireCurrentWorkspace(composeRoot);
              await bridge.createTodo(composeRoot, payload);
              toast.success('已新建待办');
              if (useAppStore.getState().projectRoot === composeRoot) await refreshTodos();
              setComposeRoot('');
            }}
          />
        </Suspense>
      )}
    </div>
  );
}

export function LibraryPage() {
  const { sources, worktrees, projectRoot, refreshSources } = useAppStore();
  const [dialogOpen, setDialogOpen] = useState(false);
  const [dialogRoot, setDialogRoot] = useState('');

  const handlePull = async (alias: string) => {
    try {
      requireCurrentWorkspace(projectRoot);
      await bridge.pullSource(projectRoot, alias, true);
      toast.success(`已刷新资料源：${alias}`);
      if (useAppStore.getState().projectRoot === projectRoot) await refreshSources();
    } catch (err) {
      toast.error(`刷新失败：${err instanceof Error ? err.message : String(err)}`);
    }
  };

  const handleDelete = async (alias: string) => {
    if (!window.confirm(`从当前工作区移除资料源 ${alias}？`)) return;
    try {
      requireCurrentWorkspace(projectRoot);
      await bridge.removeSource(projectRoot, alias);
      toast.success(`已移除资料源：${alias}`);
      if (useAppStore.getState().projectRoot === projectRoot) await refreshSources();
    } catch (err) {
      toast.error(`移除失败：${err instanceof Error ? err.message : String(err)}`);
    }
  };

  return (
    <div className="mx-auto flex max-w-5xl flex-col gap-5">
      <div className="flex items-center justify-between">
        <h1 className="text-lg font-semibold">资料</h1>
        <Button disabled={!projectRoot || (sources.status !== 'ready' && sources.status !== 'empty')} onClick={() => { setDialogRoot(dialogRoot || projectRoot); setDialogOpen(true); }}>
          <Plus className="h-3.5 w-3.5" />
          <span>登记资料源</span>
        </Button>
      </div>

      <Card className="flex flex-col gap-3">
        <h2 className="text-sm font-medium">工作区资料源（蓝湖 / 文档 / 接口）</h2>
        {sources.status === 'loading' && <StateBanner kind="loading" message="读取资料源..." />}
        {sources.status === 'empty' && <StateBanner kind="empty" message={sources.message ?? '尚未登记资料源'} />}
        {sources.status === 'error' && <StateBanner kind="error" message={`资料源读取失败：${sources.error}`} />}
        {sources.status === 'ready' && (
          <ul className="divide-y divide-[var(--border)] text-xs">
            {sources.data.map((s) => (
              <li key={s.alias} className="flex items-center justify-between gap-2 py-2.5">
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <span className="font-medium">{s.alias}</span>
                    <Badge>{s.kind}</Badge>
                  </div>
                  <div className="mt-0.5 truncate text-[11px] text-[var(--fg-muted)]">{s.url}</div>
                </div>
                <div className="flex shrink-0 items-center gap-1">
                  <Button variant="outline" onClick={() => void handlePull(s.alias)}>
                    <RefreshCw className="h-3 w-3" />
                    <span>拉取</span>
                  </Button>
                  {s.url.startsWith('http') && (
                    <Button
                      variant="ghost"
                      className="h-8 w-8 p-0"
                      onClick={() => void bridge.openExternalUrl(s.url)}
                      title="在浏览器打开"
                    >
                      <ExternalLink className="h-3.5 w-3.5" />
                    </Button>
                  )}
                  <Button
                    variant="ghost"
                    className="h-8 w-8 p-0"
                    disabled={Boolean(s.libraryId)}
                    onClick={() => void handleDelete(s.alias)}
                    title="移除"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </Card>

      <Card className="flex flex-col gap-3">
        <h2 className="text-sm font-medium">Git Worktrees</h2>
        {worktrees.status === 'loading' && <StateBanner kind="loading" message="扫描 Git Worktrees..." />}
        {worktrees.status === 'empty' && <StateBanner kind="empty" message="暂无额外 Worktree" />}
        {worktrees.status === 'error' && <StateBanner kind="error" message={`Worktree 读取失败：${worktrees.error}`} />}
        {worktrees.status === 'ready' && (
          <ul className="divide-y divide-[var(--border)] text-xs">
            {worktrees.data.map((w) => (
              <li key={w.path} className="flex items-center justify-between py-2">
                <span className="truncate font-mono">{w.path}</span>
                <Badge>{w.branch ?? w.head ?? 'detached'}</Badge>
              </li>
            ))}
          </ul>
        )}
      </Card>

      <SourceDialog
        open={dialogOpen}
        onClose={() => setDialogOpen(false)}
        onSave={async (source) => {
          requireCurrentWorkspace(dialogRoot);
          const current = useAppStore.getState().sources;
          if (current.status !== 'ready' && current.status !== 'empty') throw new Error('请先成功读取资料列表。');
          const existing = current.status === 'ready' ? current.data.find(item => item.alias === source.alias) : undefined;
          if (existing?.libraryId) throw new Error('共享资料请在资料库编辑。');
          if (existing && !window.confirm(`覆盖工作区资料源 ${source.alias}？`)) {
            throw new Error('已取消覆盖，表单内容未丢失。');
          }
          await bridge.saveSource(dialogRoot, source);
          toast.success(`已登记资料源：${source.alias}`);
          if (useAppStore.getState().projectRoot === dialogRoot) await refreshSources();
          setDialogRoot('');
        }}
      />
    </div>
  );
}

export function ToolsPage() {
  const { plugins } = useAppStore();
  return (
    <div className="mx-auto flex max-w-5xl flex-col gap-4">
      <h1 className="text-lg font-semibold">工具与外部插件</h1>
      <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
        <Link to="/tools/quiteer-pilot" aria-label="Quiteer Pilot (qpilot)">
          <Card className="hover:border-[var(--fg-muted)]">
            <div className="flex items-center justify-between">
              <span className="text-sm font-medium">Quiteer Pilot (qpilot)</span>
              <Badge tone="ok">external · #260</Badge>
            </div>
            <p className="mt-1 text-xs text-[var(--fg-muted)]">
              单二进制原生 CDP 验收引擎：支持 repl 长连接、同源 iframe / Shadow DOM 与 qpilot.event.v1 卫星事件流
            </p>
          </Card>
        </Link>
        {plugins.status === 'ready' &&
          plugins.data.map((p) => (
            <Link key={p.id} to={`/tools/${p.id}`}>
              <Card className="hover:border-[var(--fg-muted)]">
                <div className="flex items-center justify-between">
                  <span className="text-sm font-medium">{p.name}</span>
                  <Badge>{p.tier}</Badge>
                </div>
                <p className="mt-1 text-xs text-[var(--fg-muted)]">{p.description ?? p.id}</p>
              </Card>
            </Link>
          ))}
      </div>
      {plugins.status === 'loading' && <StateBanner kind="loading" message="扫描外部插件..." />}
      {plugins.status === 'error' && <StateBanner kind="error" message={`插件扫描失败：${plugins.error}`} />}
    </div>
  );
}

export function PluginDetailPage() {
  const { id } = useParams();
  const { plugins } = useAppStore();
  const item = plugins.status === 'ready' ? plugins.data.find((p) => p.id === id) : undefined;
  const isPilot = id === 'quiteer-pilot';

  return (
    <div className="mx-auto flex max-w-5xl flex-col gap-4">
      <div className="flex items-center justify-between">
        <h1 className="text-lg font-semibold">插件详情：{isPilot ? 'Quiteer Pilot (qpilot)' : (item?.name ?? id)}</h1>
        <Badge>{isPilot ? 'v0.4.0+' : (item?.version ?? 'external')}</Badge>
      </div>
      <Card className="flex flex-col gap-3 text-xs text-[var(--fg-muted)]">
        {isPilot ? (
          <>
            <p>外部单二进制 CDP 验收引擎，通过标准 CLI JSON / NDJSON 协议零侵入接入 Loom（#260）：</p>
            <pre className="rounded bg-[var(--bg)] p-3 font-mono text-[11px] text-[var(--fg)]">
{`qpilot doctor --json
qpilot upgrade --with-skill --json
qpilot events   # 订阅 qpilot.event.v1 实时验收事件流`}
            </pre>
          </>
        ) : (
          <p>{item?.description ?? `通过标准路由 shadow-check plugin run ${id} <action> --json 调用。`}</p>
        )}
      </Card>
    </div>
  );
}

export function MonitorPage() {
  const { telemetry, ports, daemon, projectRoot, refreshAll } = useAppStore();

  const handleDaemon = async (start: boolean) => {
    try {
      requireCurrentWorkspace(projectRoot);
      if (start) await bridge.startDaemon(projectRoot);
      else await bridge.stopDaemon(projectRoot);
      toast.success(start ? 'Daemon 已启动' : 'Daemon 已停止');
      await refreshAll();
    } catch (err) {
      toast.error(`Daemon 操作失败：${err instanceof Error ? err.message : String(err)}`);
    }
  };

  return (
    <div className="mx-auto flex max-w-5xl flex-col gap-4">
      <div className="flex items-center justify-between">
        <h1 className="text-lg font-semibold">监控</h1>
        <div className="flex gap-2">
          <Button variant="outline" disabled={!projectRoot} onClick={() => void handleDaemon(true)}>
            <Play className="h-3.5 w-3.5" />
            <span>启动 Daemon</span>
          </Button>
          <Button variant="outline" disabled={!projectRoot} onClick={() => void handleDaemon(false)}>
            <Square className="h-3.5 w-3.5" />
            <span>停止 Daemon</span>
          </Button>
        </div>
      </div>

      <Card className="flex flex-col gap-2">
        <h2 className="text-sm font-medium">Daemon 健康与遥测</h2>
        {daemon.status === 'error' && <StateBanner kind="error" message={`Daemon 状态异常：${daemon.error}`} />}
        {telemetry.status === 'loading' && <StateBanner kind="loading" message="读取遥测..." />}
        {telemetry.status === 'empty' && <StateBanner kind="empty" message="暂无遥测指标" />}
        {telemetry.status === 'error' && <StateBanner kind="error" message={`遥测读取失败：${telemetry.error}`} />}
        {telemetry.status === 'ready' && (
          <pre className="max-h-48 overflow-auto rounded bg-[var(--bg)] p-2.5 text-[11px] text-[var(--fg-muted)]">
            {JSON.stringify(telemetry.data, null, 2)}
          </pre>
        )}
      </Card>

      <Card className="flex flex-col gap-2">
        <h2 className="text-sm font-medium">本地监听端口（Port Radar）</h2>
        {ports.status === 'loading' && <StateBanner kind="loading" message="扫描监听端口..." />}
        {ports.status === 'empty' && <StateBanner kind="empty" message="当前无监听端口" />}
        {ports.status === 'error' && <StateBanner kind="error" message={`端口扫描失败：${ports.error}`} />}
        {ports.status === 'ready' && (
          <ul className="divide-y divide-[var(--border)] text-xs">
            {ports.data.slice(0, 15).map((p, i) => (
              <li key={`${p.port}-${i}`} className="flex items-center justify-between py-1.5">
                <span className="font-mono">:{p.port} {p.process ?? ''}</span>
                <Badge>{p.pid ? `PID ${p.pid}` : p.address ?? 'tcp'}</Badge>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}

export function SettingsPage() {
  const { theme, toggleTheme, projectRoot } = useAppStore();
  return (
    <div className="mx-auto flex max-w-5xl flex-col gap-4">
      <h1 className="text-lg font-semibold">设置</h1>
      <Card className="flex items-center justify-between">
        <div>
          <div className="text-sm font-medium">外观主题</div>
          <div className="text-xs text-[var(--fg-muted)]">Vercel Geist Dark / Light 1:1 极简基线（自动持久化）</div>
        </div>
        <Button variant="outline" onClick={toggleTheme}>
          当前：{theme === 'dark' ? '深色' : '浅色'}（点击切换）
        </Button>
      </Card>
      <Card className="text-xs text-[var(--fg-muted)]">
        当前工作区路径：<span className="font-mono text-[var(--fg)]">{projectRoot}</span>
      </Card>
      <HarnessPanel key={projectRoot} />
    </div>
  );
}
