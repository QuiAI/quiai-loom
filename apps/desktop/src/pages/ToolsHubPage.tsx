import { useSearchParams } from 'react-router-dom';
import { Plug, Sparkles, Wrench } from 'lucide-react';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { HarnessPage } from '@/pages/HarnessPage';
import { SkillsPage } from '@/pages/SkillsPage';
import { ToolsPage } from '@/pages/ToolsPage';

export function ToolsHubPage({ defaultTab = 'plugins' }: { defaultTab?: 'plugins' | 'skills' | 'harness' }) {
  const [params, setParams] = useSearchParams();
  const raw = params.get('tab');
  const tab = raw === 'skills' || raw === 'harness' || raw === 'plugins' ? raw : defaultTab;

  return (
    <Tabs
      value={tab}
      onValueChange={(v) => setParams({ tab: v }, { replace: true })}
      className="mx-auto flex max-w-6xl flex-col gap-4"
    >
      <div className="flex items-center justify-between">
        <TabsList>
          <TabsTrigger value="plugins" className="gap-1.5">
            <Wrench className="h-3.5 w-3.5" />
            插件市场
          </TabsTrigger>
          <TabsTrigger value="skills" className="gap-1.5">
            <Sparkles className="h-3.5 w-3.5" />
            Skills 技能
          </TabsTrigger>
          <TabsTrigger value="harness" className="gap-1.5">
            <Plug className="h-3.5 w-3.5" />
            AI 接管与规则
          </TabsTrigger>
        </TabsList>
      </div>
      <TabsContent value="plugins">
        <ToolsPage />
      </TabsContent>
      <TabsContent value="skills">
        <SkillsPage />
      </TabsContent>
      <TabsContent value="harness">
        <HarnessPage />
      </TabsContent>
    </Tabs>
  );
}
