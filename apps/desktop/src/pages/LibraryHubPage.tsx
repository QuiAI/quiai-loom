import { useSearchParams } from 'react-router-dom';
import { Layers, Table2 } from 'lucide-react';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { FeishuPage } from '@/pages/FeishuPage';
import { LanhuLibraryPage } from '@/pages/LanhuLibraryPage';

export function LibraryHubPage({ defaultTab = 'lanhu' }: { defaultTab?: 'lanhu' | 'feishu' }) {
  const [params, setParams] = useSearchParams();
  const tab = params.get('tab') === 'feishu' ? 'feishu' : params.get('tab') === 'lanhu' ? 'lanhu' : defaultTab;

  return (
    <Tabs
      value={tab}
      onValueChange={(v) => setParams({ tab: v }, { replace: true })}
      className="flex h-full min-h-0 flex-col gap-3"
    >
      <div className="flex items-center justify-between">
        <TabsList>
          <TabsTrigger value="lanhu" className="gap-1.5">
            <Layers className="h-3.5 w-3.5" />
            蓝湖与资料库
          </TabsTrigger>
          <TabsTrigger value="feishu" className="gap-1.5">
            <Table2 className="h-3.5 w-3.5" />
            飞书表格与任务
          </TabsTrigger>
        </TabsList>
      </div>
      <TabsContent value="lanhu" className="min-h-0 flex-1">
        <LanhuLibraryPage />
      </TabsContent>
      <TabsContent value="feishu" className="min-h-0 flex-1 overflow-auto">
        <FeishuPage />
      </TabsContent>
    </Tabs>
  );
}
