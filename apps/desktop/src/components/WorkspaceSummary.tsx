import { useEffect, useState } from 'react';
import type { DirectoryWorkspace } from '@quiai/loom-protocol';
import { ArrowUpRight, RefreshCw } from 'lucide-react';
import { historyBridge, type HistoryListResult } from '@/bridge/history';
import { monitorBridge } from '@/bridge/monitor';
import { opsBridge } from '@/bridge/ops';
import { skillsBridge } from '@/bridge/skills';
import { readWorkspace } from '@/lib/workspaceReads';
import { Button, StateBanner } from '@/components/ui/primitives';
import { SpotlightCard } from '@/components/react-bits/SpotlightCard';

const titles = { monitor: '用量与调用', history: '操作历史', skills: '项目技能', harness: '项目预检' };
export type SummaryArea = keyof typeof titles;

async function inspect(area: SummaryArea, root: string): Promise<string[]> {
  switch (area) {
    case 'history': {
      const page = await historyBridge.request<HistoryListResult>({ action: 'list', project: root, page: 0 });
      if (page.unreadable?.length) throw new Error('部分历史记录无法读取');
      return [page.total + ' 条操作', ...page.items.slice(0, 5).map(row => row.action)];
    }
    case 'monitor': {
      const data = await monitorBridge.queryTelemetry(root);
      return [data.totalCalls === undefined ? '近期记录' : data.totalCalls + ' 次调用',
        ...(data.events ?? []).slice(0, 5).map(event => event.tool)];
    }
    case 'skills': {
      const list = (await skillsBridge.readSkills(root)).filter(skill => skill.scope === 'project');
      return [list.length + ' 项技能', ...list.map(skill => skill.name + ' · ' + skill.client)];
    }
    case 'harness': {
      const result = await opsBridge.runProjectPreflight(root);
      if (!result.exists) throw new Error('项目目录不可用');
      return ['目录可用', ...[result.hasVue && 'Vue', result.hasTsconfig && 'TypeScript',
        result.hasTauri && 'Tauri', result.hasElectron && 'Electron'].filter((name): name is string => !!name)];
    }
  }
}

export function WorkspaceSummary({ group, area, onSelect }: {
  group: DirectoryWorkspace; area: SummaryArea; onSelect: (root: string) => void;
}) {
  const [rows, setRows] = useState<Awaited<ReturnType<typeof readWorkspace<string[]>>>>();
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    setRows(undefined);
    void readWorkspace(group.folders, root => inspect(area, root), controller.signal)
      .then(next => { if (!controller.signal.aborted) setRows(next); });
    return () => controller.abort();
  }, [area, group, revision]);

  return <section aria-label="工作区汇总" className="space-y-3">
    <div className="flex items-center justify-between">
      <h2 className="text-sm font-semibold">{titles[area]} · {group.name}</h2>
      <Button variant="outline" size="sm" disabled={!rows} onClick={() => setRevision(n => n + 1)}>
        <RefreshCw className="size-3" />刷新全部
      </Button>
    </div>
    {!rows && <StateBanner kind="loading" message="正在读取各仓库…" />}
    {rows?.map(row => <SpotlightCard key={row.root} className="flex items-center gap-4 p-3 text-xs">
      <div className="min-w-0 flex-1 space-y-1">
        <p className="break-all font-medium">{row.root}</p>
        {'error' in row ? <p className="text-[var(--danger-fg)]">{String(row.error)}</p>
          : <p className="break-words text-[var(--fg-muted)]">{row.data.join(' · ')}</p>}
      </div>
      <Button variant="outline" size="sm" onClick={() => onSelect(row.root)}>单仓详情<ArrowUpRight className="size-3" /></Button>
    </SpotlightCard>)}
  </section>;
}
