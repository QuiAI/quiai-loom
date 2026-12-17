import { lazy, Suspense, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { Play, Plus, Square, Terminal } from 'lucide-react';
import { toast } from 'sonner';
import { bridge } from '@/bridge/tauri';
import { Badge, Button, Card, StateBanner } from '@/components/ui/primitives';
import { useAppStore } from '@/stores/useAppStore';

const TodoComposerModal = lazy(async () => ({
  default: (await import('@/components/TodoComposerModal')).TodoComposerModal,
}));

export function WorkbenchPage() {
  const { todos, plugins, diagnostics, projectRoot, refreshAll } = useAppStore();
  const [composeOpen, setComposeOpen] = useState(false);
  const [composerVisited, setComposerVisited] = useState(false);

  const handleTriggerLint = async () => {
    try {
      await bridge.triggerLint(projectRoot);
      toast.success('已触发诊断检查');
      await refreshAll();
    } catch (err) {
      toast.error(`触发诊断失败：${err instanceof Error ? err.message : String(err)}`);
    }
  };

  return (
    <div className="mx-auto flex max-w-5xl flex-col gap-5">
      <header className="flex items-center justify-between">
        <div>
          <h1 className="text-lg font-semibold tracking-tight">工作台</h1>
          <p className="text-xs text-[var(--fg-muted)]">查看工作区的待办、诊断与可用工具</p>
        </div>
        <div className="flex items-center gap-2">
          <Button variant="outline" disabled={!projectRoot} onClick={handleTriggerLint}>
            <Terminal className="h-3.5 w-3.5" />
            <span>立即诊断</span>
          </Button>
          <Button onClick={() => { setComposerVisited(true); setComposeOpen(true); }}>
            <Plus className="h-3.5 w-3.5" />
            <span>预览待办编辑器</span>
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
        {todos.status === 'idle' && <p className="text-xs text-[var(--fg-muted)]">请选择工作区后查看待办。</p>}
        {todos.status === 'loading' && <StateBanner kind="loading" message="正在读取待办队列..." />}
        {todos.status === 'empty' && <StateBanner kind="empty" message={todos.message ?? '当前无待办'} />}
        {todos.status === 'error' && <StateBanner kind="error" message={`待办读取失败：${todos.error}`} />}
        {todos.status === 'ready' && (
          <ul className="divide-y divide-[var(--border)] text-xs">
            {todos.data.slice(0, 8).map((t) => (
              <li key={t.id} className="flex items-center justify-between py-2">
                <span className={t.done ? 'line-through text-[var(--fg-muted)]' : ''}>{t.title}</span>
                <Badge>{t.id}</Badge>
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
        {plugins.status === 'empty' && <StateBanner kind="empty" message={plugins.message ?? '暂无外部插件'} />}
        {plugins.status === 'error' && <StateBanner kind="error" message={`插件读取失败：${plugins.error}`} />}
      </section>

      {composerVisited && (
        <Suspense fallback={<StateBanner kind="loading" message="正在加载编辑器…" />}>
          <TodoComposerModal open={composeOpen} onClose={() => setComposeOpen(false)} />
        </Suspense>
      )}
    </div>
  );
}

export function TodosPage() {
  const { todos } = useAppStore();
  return (
    <div className="mx-auto flex max-w-5xl flex-col gap-4">
      <h1 className="text-lg font-semibold">待办</h1>
      {todos.status === 'idle' && <p className="text-xs text-[var(--fg-muted)]">请选择工作区后查看待办。</p>}
        {todos.status === 'loading' && <StateBanner kind="loading" message="加载待办..." />}
      {todos.status === 'empty' && <StateBanner kind="empty" message="当前没有待办事项" />}
      {todos.status === 'error' && <StateBanner kind="error" message={`读取待办失败：${todos.error}`} />}
      {todos.status === 'ready' && (
        <Card>
          <ul className="divide-y divide-[var(--border)] text-xs">
            {todos.data.map((t) => (
              <li key={t.id} className="flex items-center justify-between py-2.5">
                <span className={t.done ? 'line-through text-[var(--fg-muted)]' : ''}>{t.title}</span>
                <Badge>{t.id}</Badge>
              </li>
            ))}
          </ul>
        </Card>
      )}
    </div>
  );
}

export function LibraryPage() {
  const { worktrees } = useAppStore();
  return (
    <div className="mx-auto flex max-w-5xl flex-col gap-4">
      <h1 className="text-lg font-semibold">资料与工作区索引</h1>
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
    </div>
  );
}

export function ToolsPage() {
  const { plugins } = useAppStore();
  return (
    <div className="mx-auto flex max-w-5xl flex-col gap-4">
      <h1 className="text-lg font-semibold">工具与外部插件</h1>
      {plugins.status === 'loading' && <StateBanner kind="loading" message="扫描插件..." />}
      {plugins.status === 'empty' && <StateBanner kind="empty" message="未发现外部插件（支持接入 quiteer-pilot 等外部工具）" />}
      {plugins.status === 'error' && <StateBanner kind="error" message={`插件扫描失败：${plugins.error}`} />}
      {plugins.status === 'ready' && (
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
          {plugins.data.map((p) => (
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
      )}
    </div>
  );
}

export function PluginDetailPage() {
  const { id } = useParams();
  const { plugins } = useAppStore();
  const item = plugins.status === 'ready' ? plugins.data.find((p) => p.id === id) : undefined;
  return (
    <div className="mx-auto flex max-w-5xl flex-col gap-4">
      <div className="flex items-center justify-between">
        <h1 className="text-lg font-semibold">插件详情：{item?.name ?? id}</h1>
        <Badge>{item?.version ?? 'unknown'}</Badge>
      </div>
      <Card className="text-xs text-[var(--fg-muted)]">
        <p>{item?.description ?? '该插件通过标准 shadow-check plugin run <id> <action> --json 协议运行。'}</p>
      </Card>
    </div>
  );
}

export function MonitorPage() {
  const { telemetry, ports, daemon, projectRoot, refreshAll } = useAppStore();

  const handleDaemon = async (start: boolean) => {
    try {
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
          <div className="text-xs text-[var(--fg-muted)]">切换深色或浅色主题</div>
        </div>
        <Button variant="outline" onClick={toggleTheme}>
          当前：{theme === 'dark' ? '深色' : '浅色'}（点击切换）
        </Button>
      </Card>
      <Card className="text-xs text-[var(--fg-muted)]">
        当前工作区路径：<span className="font-mono text-[var(--fg)]">{projectRoot || '未选择'}</span>
      </Card>
    </div>
  );
}
