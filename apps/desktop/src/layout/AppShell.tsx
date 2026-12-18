import { useEffect, useState } from 'react';
import { NavLink, Outlet } from 'react-router-dom';
import {
  Activity,
  BookOpen,
  CheckSquare,
  FolderPlus,
  LayoutGrid,
  Moon,
  RefreshCw,
  Search,
  Settings,
  Sun,
  Wrench,
} from 'lucide-react';
import { toast } from 'sonner';
import { opsBridge } from '@/bridge/ops';
import { CommandPalette } from '@/components/CommandPalette';
import { Button } from '@/components/ui/button';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { cn } from '@/lib/utils';
import { useAppStore } from '@/stores/useAppStore';

const NAV = [
  { to: '/', label: '工作台', icon: LayoutGrid },
  { to: '/todos', label: '待办', icon: CheckSquare },
  { to: '/library', label: '资料', icon: BookOpen },
  { to: '/tools', label: '插件', icon: Wrench },
  { to: '/monitor', label: '监控', icon: Activity },
];

export function AppShell() {
  const {
    theme,
    toggleTheme,
    workspaces,
    activeWorkspaceId,
    daemon,
    init,
    refreshAll,
    selectWorkspace,
    addWorkspace,
  } = useAppStore();
  const [paletteOpen, setPaletteOpen] = useState(false);

  useEffect(() => {
    const label =
      daemon.status === 'ready'
        ? `Quiteer Loom · 在线`
        : 'Quiteer Loom · 待命';
    void opsBridge.updateTrayStatus(label);
  }, [daemon.status]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setPaletteOpen((v) => !v);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  useEffect(() => {
    document.getElementById('desktop-startup')?.dispatchEvent(new Event('startup-ready'));
    void init();
  }, [init]);

  const handleAddWorkspace = async () => {
    try {
      const added = await addWorkspace();
      if (added) toast.success(`已切换工作区：${added.name}`);
    } catch (err) {
      toast.error(`添加工作区失败：${err instanceof Error ? err.message : String(err)}`);
    }
  };

  return (
    <div className="flex h-screen flex-col bg-[var(--bg)] text-[var(--fg)]">
      <div className="flex min-h-0 flex-1">
        <aside className="flex w-56 shrink-0 flex-col border-r border-[var(--border)] bg-[var(--sidebar)] p-3 select-none">
          <div className="mb-3 flex items-center justify-between px-1">
            <div className="flex items-center gap-2">
              <span className="flex h-6 w-6 items-center justify-center rounded-md bg-[var(--accent)] text-[var(--accent-fg)] shadow-xs">
                <svg className="h-3.5 w-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2">
                  <path d="M4 6h16M4 12h16M4 18h16M8 4v16M16 4v16" />
                </svg>
              </span>
              <span className="text-[13px] font-semibold tracking-tight">Quiteer Loom</span>
              <span className="rounded bg-[var(--border)] px-1 py-0.5 font-mono text-[9px] text-[var(--fg-muted)]">v0.5</span>
            </div>
            <Button variant="ghost" className="h-7 w-7 p-0" onClick={toggleTheme} title="切换主题">
              {theme === 'dark' ? <Sun className="h-3.5 w-3.5" /> : <Moon className="h-3.5 w-3.5" />}
            </Button>
          </div>

          <div className="mb-3 flex items-center gap-1">
            <Select
                value={activeWorkspaceId ?? ''}
                onValueChange={(val) => {
                  const found = workspaces.find((w) => w.id === val);
                  if (found) selectWorkspace(found);
                }}
              >
                <SelectTrigger aria-label="切换工作区" className="min-w-0 flex-1">
                  <SelectValue placeholder="选择工作区…" />
                </SelectTrigger>
                <SelectContent>
                  {workspaces.map((w) => (
                    <SelectItem key={w.id} value={w.id}>
                      {w.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            <Button
              variant="outline"
              className="h-8 w-8 shrink-0 p-0"
              onClick={() => void handleAddWorkspace()}
              title="添加工作区目录"
            >
              <FolderPlus className="h-3.5 w-3.5" />
            </Button>
          </div>

          <button
            type="button"
            onClick={() => setPaletteOpen(true)}
            className="mb-2 flex h-8 items-center justify-between rounded-md border border-[var(--border)] bg-[var(--bg)] px-2.5 text-xs text-[var(--fg-muted)] hover:bg-[var(--surface-elevated)]"
          >
            <span className="inline-flex items-center gap-1.5">
              <Search className="h-3.5 w-3.5" />
              快速跳转…
            </span>
            <kbd className="rounded border border-[var(--border)] px-1 text-[10px]">Ctrl K</kbd>
          </button>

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
                      ? 'bg-[var(--surface-elevated)] text-[var(--fg)] shadow-[var(--pill-shadow)] font-semibold'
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
                  ? 'bg-[var(--surface-elevated)] text-[var(--fg)] shadow-[var(--pill-shadow)] font-semibold'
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
            <span className="inline-flex items-center gap-1.5 font-medium text-[var(--ok-fg)]">
              <span className="h-1.5 w-1.5 rounded-full bg-emerald-500 animate-pulse" />
              {daemon.data.online ? '在线' : '离线'} {daemon.data.version ?? ''}
            </span>
          )}
          {daemon.status === 'empty' && <span>{daemon.message ?? '未选择工作区'}</span>}
          {daemon.status === 'error' && (
            <span className="text-[var(--danger-fg)]">读取失败（{daemon.error}）</span>
          )}
          {(daemon.status === 'idle' || daemon.status === 'loading') && <span>检测中...</span>}
        </div>
        <div className="flex items-center gap-3">
          <button
            type="button"
            className="inline-flex items-center gap-1 hover:text-[var(--fg)] cursor-pointer"
            onClick={() => void refreshAll()}
          >
            <RefreshCw className="h-3 w-3" />
            <span>刷新</span>
          </button>
          <button
            type="button"
            className="hover:text-[var(--fg)] cursor-pointer"
            onClick={() => void opsBridge.hideToTray()}
          >
            收到托盘
          </button>
        </div>
      </footer>
      <CommandPalette open={paletteOpen} onClose={() => setPaletteOpen(false)} />
    </div>
  );
}