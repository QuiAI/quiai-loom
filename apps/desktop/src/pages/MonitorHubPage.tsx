import { DirectoryScope } from '@/components/WorkspacePicker';
import { useSearchParams } from 'react-router-dom';
import { Activity, History, Server } from 'lucide-react';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { DevOpsPage } from '@/pages/DevOpsPage';
import { HistoryPage } from '@/pages/HistoryPage';
import { MonitorPage } from '@/pages/MonitorPage';

export function MonitorHubPage({ defaultTab = 'usage' }: { defaultTab?: 'usage' | 'history' | 'devops' }) {
  const [params, setParams] = useSearchParams();
  const raw = params.get('tab');
  const tab = raw === 'history' || raw === 'devops' || raw === 'usage' ? raw : defaultTab;

  return (
    <Tabs
      value={tab}
      onValueChange={(v) => setParams({ tab: v }, { replace: true })}
      className="mx-auto flex max-w-6xl flex-col gap-4"
    >
      <div className="flex items-center justify-between">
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
      </div>
      <TabsContent value="usage">
        <MonitorPage />
      </TabsContent>
      <TabsContent value="history">
        <DirectoryScope area="history" placeholder="全部目录">{root => <HistoryPage projectRoot={root} />}</DirectoryScope>
      </TabsContent>
      <TabsContent value="devops">
        <DirectoryScope area="git" plugin="git-safety">{root => <DevOpsPage projectRoot={root} />}</DirectoryScope>
      </TabsContent>
    </Tabs>
  );
}
