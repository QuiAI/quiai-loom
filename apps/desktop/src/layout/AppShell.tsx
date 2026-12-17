import { useEffect } from 'react';
import { NavLink, Outlet } from 'react-router-dom';
import {
  Activity,
  BookOpen,
  CheckSquare,
  FolderOpen,
  LayoutGrid,
  Moon,
  RefreshCw,
  Settings,
  Sun,
  Wrench,
} from 'lucide-react';
import { toast } from 'sonner';
import { bridge } from '@/bridge/tauri';
import { Button } from '@/components/ui/primitives';
import { cn } from '@/lib/utils';
import { useAppStore } from '@/stores/useAppStore';

const NAV = [
  { to: '/', label: '工作台', icon: LayoutGrid },
  { to: '/todos', label: '待办', icon: CheckSquare },
  { to: '/library', label: '资料', icon: BookOpen },
  { to: '/tools', label: '工具', icon: Wrench },
  { to: '/monitor', label: '监控', icon: Activity },
];

export function AppShell() {
  const { theme, toggleTheme, workspaceName, projectRoot, daemon, init, refreshAll, setWorkspace } =
    useAppStore();

  useEffect(() => {
    document.getElementById('desktop-startup')?.dispatchEvent(new Event('startup-ready'));
    void init();
  }, [init]);

  const handlePickWorkspace = async () => {
    try {
      const dir = await bridge.pickWorkspaceDirectory(projectRoot);
      if (dir) {
        const name = dir.split(/[\/]/).filter(Boolean).pop() ?? dir;
        setWorkspace(name, dir);
        toast.success(`已切换工作区：${name}`);
      }
    } catch (err) {
      toast.error(`切换工作区失败：${err instanceof Error ? err.message : String(err)}`);
    }
  };

  return (
    <div className="flex h-screen flex-col bg-[var(--bg)] text-[var(--fg)]">
      <div className="flex min-h-0 flex-1">
        <aside className="flex w-52 shrink-0 flex-col border-r border-[var(--border)] bg-[var(--surface)] p-3">
          <div className="mb-3 flex items-center justify-between px-1">
            <span className="text-sm font-semibold tracking-tight">Quiteer Loom</span>
            <Button variant="ghost" className="h-7 w-7 p-0" onClick={toggleTheme} title="切换主题">
              {theme === 'dark' ? <Sun className="h-3.5 w-3.5" /> : <Moon className="h-3.5 w-3.5" />}
            </Button>
          </div>

          <Button
            variant="outline"
            className="mb-3 justify-start truncate text-xs"
            onClick={handlePickWorkspace}
            title={workspaceName}
          >
            <FolderOpen className="h-3.5 w-3.5 shrink-0" />
            <span className="truncate">{workspaceName}</span>
          </Button>

          <nav className="flex flex-1 flex-col gap-1">
            {NAV.map(({ to, label, icon: Icon }) => (
              <NavLink
                key={to}
                to={to}
                end={to === '/'}
                className={({ isActive }) =>
                  cn(
                    'flex items-center gap-2 rounded-md px-2.5 py-1.5 text-xs font-medium transition-colors',
                    isActive
                      ? 'bg-[var(--accent)] text-[var(--accent-fg)]'
                      : 'text-[var(--fg-muted)] hover:bg-[var(--surface-elevated)] hover:text-[var(--fg)]',
                  )
                }
              >
                <Icon className="h-3.5 w-3.5" />
                <span>{label}</span>
              </NavLink>
            ))}
          </nav>

          <NavLink
            to="/settings"
            className={({ isActive }) =>
              cn(
                'mt-2 flex items-center gap-2 rounded-md px-2.5 py-1.5 text-xs font-medium transition-colors',
                isActive
                  ? 'bg-[var(--accent)] text-[var(--accent-fg)]'
                  : 'text-[var(--fg-muted)] hover:bg-[var(--surface-elevated)] hover:text-[var(--fg)]',
              )
            }
          >
            <Settings className="h-3.5 w-3.5" />
            <span>设置</span>
          </NavLink>
        </aside>

        <main className="min-w-0 flex-1 overflow-auto p-6">
          <Outlet />
        </main>
      </div>

      <footer className="flex h-7 shrink-0 items-center justify-between border-t border-[var(--border)] bg-[var(--surface)] px-3 text-[11px] text-[var(--fg-muted)]">
        <div className="flex items-center gap-2">
          <span>Daemon:</span>
          {daemon.status === 'ready' && (
            <span className="text-[var(--ok-fg)]">
              {daemon.data.online ? '在线' : '离线'} {daemon.data.version ?? ''}
            </span>
          )}
          {daemon.status === 'error' && (
            <span className="text-[var(--danger-fg)]">读取失败（{daemon.error}）</span>
          )}
          {daemon.status === 'idle' && <span>未选择工作区</span>}
          {daemon.status === 'loading' && <span>检测中...</span>}
        </div>
        <button
          className="inline-flex items-center gap-1 hover:text-[var(--fg)] cursor-pointer"
          onClick={() => void refreshAll()}
        >
          <RefreshCw className="h-3 w-3" />
          <span>刷新</span>
        </button>
      </footer>
    </div>
  );
}
