import { useEffect, useState } from 'react';
import { NavLink, Outlet, useLocation } from 'react-router-dom';
import {
  Activity,
  BookOpen,
  CheckSquare,
  ChevronDown,
  Layers,
  Table2,
  LayoutGrid,
  Moon,
  RefreshCw,
  Search,
  Settings,
  Sun,
  Wrench,
} from 'lucide-react';
import { opsBridge } from '@/bridge/ops';
import { SpotlightCard } from '@/components/react-bits/SpotlightCard';
import { ServicePin } from '@/components/ServicePin';
import { DesktopUpdatePrompt } from '@/components/DesktopUpdatePrompt';
import { librarySections, serviceEnabled, services } from '@/lib/sourceSections';
import { CommandPalette } from '@/components/CommandPalette';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { useAppStore } from '@/stores/useAppStore';

const NAV = [
  { to: '/', label: '工作台', icon: LayoutGrid },
  { to: '/monitor', label: '监控', icon: Activity },
  { to: '/todos', label: '待办', icon: CheckSquare },
  { to: '/feishu', label: services.feishu, icon: Table2, service: 'feishu' },
  { to: '/lanhu', label: services.lanhu, icon: Layers, service: 'lanhu' },
  { to: '/library', label: '资料', icon: BookOpen },
  { to: '/tools', label: '插件', icon: Wrench },
] as const;

export function AppShell() {
  const {
    pinnedServices,
    plugins,
    theme,
    toggleTheme,
    daemon,
    init,
    refreshAll,
  } = useAppStore();
  const { pathname } = useLocation();
  const [libraryOpen, setLibraryOpen] = useState(true);
  useEffect(() => {
    if (pathname.startsWith('/library/')) setLibraryOpen(true);
  }, [pathname]);
  const [paletteOpen, setPaletteOpen] = useState(false);

  useEffect(() => {
    document.getElementById('desktop-startup')?.dispatchEvent(new Event('startup-ready'));
    void init();
  }, [init]);

  useEffect(() => {
    const label = daemon.status === 'ready' ? 'QuiAI Loom · 在线' : 'QuiAI Loom · 待命';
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

  return (
    <div className="flex h-screen flex-col bg-[var(--bg)] text-[var(--fg)]">
      <div className="flex min-h-0 flex-1">
        {/* Precision Neon Sidebar */}
        <aside className="relative flex w-56 shrink-0 flex-col border-r border-[var(--border)] bg-[var(--sidebar)] p-3 select-none">
          <div className="mb-3.5 flex items-center justify-between px-1">
            <div className="flex items-center gap-2">
              <img
                src={theme === 'dark' ? '/logo-dark.svg' : '/logo-light.svg'}
                alt="QuiAI Loom"
                className="h-7 w-7 shrink-0 rounded-lg shadow-xs"
              />
              <div className="leading-none">
                <div className="text-[13px] font-semibold tracking-tight">QuiAI Loom</div>
                <div className="mt-0.5 font-mono text-[9px] uppercase tracking-widest text-[var(--neon)]">
                  SHADOW STUDIO
                </div>
              </div>
            </div>
            <Button variant="ghost" size="icon" onClick={toggleTheme} title="切换深浅主题" className="h-7 w-7">
              {theme === 'dark' ? <Sun className="h-3.5 w-3.5" /> : <Moon className="h-3.5 w-3.5" />}
            </Button>
          </div>

          <SpotlightCard className="mb-3.5 rounded-lg p-0">
            <button
              type="button"
              onClick={() => setPaletteOpen(true)}
              className="flex h-8 w-full items-center justify-between rounded-lg px-2.5 text-xs text-[var(--fg-muted)] transition-colors hover:text-[var(--fg)]"
            >
              <span className="inline-flex items-center gap-1.5">
                <Search className="h-3.5 w-3.5" />
                命令面板…
              </span>
              <kbd className="rounded border border-[var(--border)] bg-[var(--surface)] px-1.5 py-0.5 font-mono text-[10px]">
                {navigator.platform.includes('Mac') ? '⌘ K' : 'Ctrl K'}
              </kbd>
            </button>
          </SpotlightCard>

          <nav aria-label="工作台主导航" className="min-h-0 flex-1 space-y-1 overflow-auto">
            {NAV.map((item) => {
              if (item.to === '/library') return (
                <div key={item.to}>
                  <Button
                    variant="ghost" aria-expanded={libraryOpen} aria-controls="library-pages"
                    className={cn('h-9 w-full justify-start gap-2.5 px-3 text-[13px]', pathname.startsWith('/library/') && 'text-[var(--fg)]')}
                    onClick={() => setLibraryOpen(open => !open)}
                  >
                    <BookOpen className="h-4 w-4" />资料
                    <ChevronDown className={cn('ml-auto h-3.5 w-3.5', !libraryOpen && '-rotate-90')} />
                  </Button>
                  <div id="library-pages" hidden={!libraryOpen} className="ml-5 border-l border-[var(--border)] pl-2">
                    {Object.entries(librarySections).map(([section, label]) => (
                      <NavLink key={section} to={`/library/${section}`} className={({ isActive }) =>
                        cn('block rounded-md px-2.5 py-2 text-xs', isActive
                          ? 'loom-nav-current text-[var(--fg)]'
                          : 'text-[var(--fg-muted)] hover:bg-[var(--surface)] hover:text-[var(--fg)]')
                      }>{label}</NavLink>
                    ))}
                  </div>
                </div>
              );
              const service = 'service' in item ? item.service : undefined;
              if (service && (!pinnedServices[service] || plugins.status !== 'ready' || !serviceEnabled(service, plugins.data))) return null;
              const Icon = item.icon;
              return (
                <div key={item.to} className="flex items-center">
                  <NavLink
                    to={item.to}
                    end={item.to === '/'}
                    className={({ isActive }) =>
                      cn(
                        'group relative flex flex-1 items-center gap-2.5 rounded-lg px-3 py-2 text-[13px] font-medium transition-all duration-150',
                        isActive
                          ? 'loom-nav-current text-[var(--fg)]'
                          : 'text-[var(--fg-muted)] hover:bg-[var(--surface)] hover:text-[var(--fg)]',
                      )
                    }
                  >
                    {({ isActive }) => (
                      <>
                        {isActive && (
                          <span className="absolute left-0 top-1/2 h-4 w-[3px] -translate-y-1/2 rounded-r-full bg-[var(--neon)] shadow-[0_0_10px_var(--neon)]" />
                        )}
                        <Icon className={cn('h-4 w-4 transition-colors', isActive && 'text-[var(--ok-fg)]')} />
                        <span>{item.label}</span>
                      </>
                    )}
                  </NavLink>
                  {service && <ServicePin service={service} compact />}
                </div>
              );
            })}
          </nav>

          <div className="mt-2 border-t border-[var(--border)] pt-2">
            <NavLink
              to="/settings"
              className={({ isActive }) =>
                cn(
                  'relative flex items-center gap-2.5 rounded-lg px-3 py-2 text-[13px] font-medium transition-all',
                  isActive
                    ? 'loom-nav-current text-[var(--fg)]'
                    : 'text-[var(--fg-muted)] hover:bg-[var(--surface)] hover:text-[var(--fg)]',
                )
              }
            >
              {({ isActive }) => (
                <>
                  {isActive && (
                    <span className="absolute left-0 top-1/2 h-4 w-[3px] -translate-y-1/2 rounded-r-full bg-[var(--neon)] shadow-[0_0_10px_var(--neon)]" />
                  )}
                  <Settings className={cn('h-4 w-4', isActive && 'text-[var(--ok-fg)]')} />
                  <span>设置</span>
                </>
              )}
            </NavLink>
          </div>
        </aside>

        {/* Architectural Dot-Grid + Ambient Glow Canvas */}
        <main className="loom-canvas min-w-0 flex-1 overflow-auto p-6">
          <DesktopUpdatePrompt />
          <Outlet />
        </main>
      </div>

      {/* Luminous Status Footer */}
      <footer className="flex h-8 shrink-0 items-center justify-between border-t border-[var(--border)] bg-[var(--sidebar)] px-4 text-[11px] text-[var(--fg-muted)]">
        <div className="flex items-center gap-2">
          {daemon.status === 'ready' ? (
            <span className="inline-flex items-center gap-1.5 rounded-full border border-[var(--ok-border)] bg-[var(--ok-bg)] px-2 py-0.5 font-medium text-[var(--ok-fg)]">
              <span className="h-1.5 w-1.5 rounded-full bg-[var(--neon)] shadow-[0_0_8px_var(--neon)] animate-pulse" />
              Daemon 在线 {daemon.data.version ?? ''}
            </span>
          ) : daemon.status === 'error' ? (
            <span className="text-[var(--danger-fg)]">Daemon 异常：{daemon.error}</span>
          ) : (
            <span>Daemon：{daemon.status === 'empty' ? daemon.message ?? '待命' : '检测中…'}</span>
          )}
        </div>
        <div className="flex items-center gap-3">
          <button
            type="button"
            className="inline-flex items-center gap-1 transition hover:text-[var(--fg)] cursor-pointer"
            onClick={() => void refreshAll()}
          >
            <RefreshCw className="h-3 w-3" />
            <span>刷新</span>
          </button>
          <button
            type="button"
            className="transition hover:text-[var(--fg)] cursor-pointer"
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
