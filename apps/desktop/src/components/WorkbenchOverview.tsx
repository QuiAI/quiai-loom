import { ArrowUpRight, Folders, ListChecks, Plus, Puzzle } from 'lucide-react';
import { Link } from 'react-router-dom';
import { Button } from '@/components/ui/button';
import { SpotlightCard } from '@/components/react-bits/SpotlightCard';
import Threads from '@/components/react-bits/Threads';
import { useAppStore } from '@/stores/useAppStore';
import { useWorkspaces } from '@/stores/useWorkspaces';

interface Props {
  newTodo: () => void;
  pending: number | undefined;
  enabled: number | undefined;
}

export function WorkbenchOverview({ newTodo, pending, enabled }: Props) {
  const dark = useAppStore(s => s.theme === 'dark');
  const { groups, loading, error } = useWorkspaces(true);
  const entries = [
    { label: '待处理', to: '/todos', icon: ListChecks, count: pending, tone: 'mint' },
    { label: '已启用插件', to: '/tools', icon: Puzzle, count: enabled, tone: 'blue' },
    { label: '工作区', to: '/settings?tab=workspaces', icon: Folders, count: loading || error ? undefined : groups.length, tone: 'violet' },
  ];

  return <>
    <header className="loom-overview relative isolate overflow-hidden rounded-2xl border border-[var(--border)] p-6 shadow-[var(--card-shadow)]">
      <div aria-hidden="true" className="loom-threads absolute inset-y-0 right-0 -z-10 w-4/5">
        <Threads color={dark ? '#28ffc3' : '#009b78'} accentColor={dark ? '#60baff' : '#3481dd'}
          amplitude={1.6} lineCount={36} thickness={0.82} softness={0.26} brightness={1.1} distance={0.50}
          angle={5} waves={1.75} opacity={dark ? 1 : 0.76} fray={0.14} split={0.08} enableMouseInteraction paused />
      </div>
      <h1 className="mb-5 text-2xl font-semibold tracking-tight">工作台</h1>
      <div className="flex gap-2">
        <Button variant="primary" onClick={newTodo}><Plus className="size-4" />新建待办</Button>
        <Button asChild variant="outline"><Link to="/tools">插件市场<ArrowUpRight className="size-3.5" /></Link></Button>
      </div>
    </header>
    <div className="grid grid-cols-3 gap-3" aria-label="工作台概览">
      {entries.map(({ label, to, icon: Icon, count, tone }) => (
        <Link key={to} to={to} className="group rounded-xl focus-visible:outline-2 focus-visible:outline-[var(--neon)]"
          title={tone === 'violet' && error ? error : undefined}>
          <SpotlightCard className="flex items-center gap-3">
            <span className="loom-tile-icon" data-tone={tone}><Icon className="size-[18px]" /></span>
            <div className="flex flex-col gap-1">
              <span className="text-xs text-[var(--fg-muted)]">{label}</span>
              <strong className="text-xl leading-6 font-semibold tabular-nums">{count ?? '—'}</strong>
            </div>
            <ArrowUpRight className="ml-auto size-3.5 self-start text-[var(--fg-muted)] opacity-70 group-hover:opacity-100 motion-safe:transition-transform motion-safe:group-hover:translate-x-0.5 motion-safe:group-hover:-translate-y-0.5" />
          </SpotlightCard>
        </Link>
      ))}
    </div>
  </>;
}
