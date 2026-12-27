import { useState, useMemo } from 'react';
import type { DirectoryWorkspace } from '@quiai/loom-protocol';
import { useWorkspaces } from '@/stores/useWorkspaces';
import { StateBanner } from '@/components/ui/primitives';
import { WorkspacePicker } from '@/components/WorkspacePicker';
import { useSearchParams } from 'react-router-dom';
import { Activity, History, Server } from 'lucide-react';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { DevOpsPage } from '@/pages/DevOpsPage';
import { HistoryPage } from '@/pages/HistoryPage';
import { MonitorPage } from '@/pages/MonitorPage';

export function MonitorHubPage({ defaultTab = 'usage' }: { defaultTab?: 'usage' | 'history' | 'devops' }) {
  const [params, setParams] = useSearchParams();
  const [group, setGroup] = useState<DirectoryWorkspace>();
  const { groups, loading, error } = useWorkspaces(true, true);
  const roots = useMemo(() => group?.folders ?? [...new Set(groups.flatMap((g) => g.folders))], [group, groups]);
  const telemetry = useMemo(() => {
    const selected = groups.filter((g) => !group || g.name === group.name);
    return [...new Set([...roots, ...selected.flatMap((g) => (g.service ? [g.service] : []))])];
  }, [roots, groups, group]);
  const scope = JSON.stringify([group?.name, roots]);
  const raw = params.get('tab');
  const tab = raw === 'history' || raw === 'devops' || raw === 'usage' ? raw : defaultTab;

  return (
    <Tabs
      value={tab}
      onValueChange={(v) => setParams({ tab: v }, { replace: true })}
      className="mx-auto flex max-w-6xl flex-col gap-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <TabsList>
          <TabsTrigger value="usage" className="gap-1.5">
            <Activity className="h-3.5 w-3.5" />
            用量与调用
          </TabsTrigger>
          <TabsTrigger value="history" className="gap-1.5">
            <History className="h-3.5 w-3.5" />
            操作历史与回滚
          </TabsTrigger>
          <TabsTrigger value="devops" className="gap-1.5">
            <Server className="h-3.5 w-3.5" />
            端口与安全快照
          </TabsTrigger>
        </TabsList>
        <WorkspacePicker
          selected={group}
          onGroup={setGroup}
          onClear={() => setGroup(undefined)}
          fallback="全部工作区"
        />
      </div>
      <TabsContent value="usage">
        {roots.length ? (
          <MonitorPage key={scope} roots={telemetry} />
        ) : (
          <StateBanner
            kind={loading ? 'loading' : error ? 'error' : 'empty'}
            message={loading ? '加载工作区…' : error ? '读取工作区失败' : '请在设置中添加工作区。'}
          />
        )}
      </TabsContent>
      <TabsContent value="history">
        <HistoryPage key={scope} workspace={group} />
      </TabsContent>
      <TabsContent value="devops">
        <DevOpsPage key={scope} roots={roots} name={group?.name} />
      </TabsContent>
    </Tabs>
  );
}
