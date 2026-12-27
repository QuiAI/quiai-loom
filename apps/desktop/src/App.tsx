import { DirectoryScope } from '@/components/WorkspacePicker';
import { HashRouter, Navigate, Route, Routes } from 'react-router-dom';
import { Toaster } from 'sonner';
import { AppShell } from '@/layout/AppShell';
import { FeishuPage } from '@/pages/FeishuPage';
import { useAppStore } from '@/stores/useAppStore';
import { librarySections, serviceEnabled, type Service } from '@/lib/sourceSections';
import { LibraryHubPage } from '@/pages/LibraryHubPage';
import { MonitorHubPage } from '@/pages/MonitorHubPage';
import { PluginDetailPage } from '@/pages/PluginDetailPage';
import { SettingsPage } from '@/pages/SettingsPage';
import { TodosPage } from '@/pages/TodosPage';
import { ToolsHubPage } from '@/pages/ToolsHubPage';
import { WorkbenchPage } from '@/pages/WorkbenchPage';

function ServicePage({ service }: { service: Service }) {
  const plugins = useAppStore(state => state.plugins);
  if (plugins.status === 'idle' || plugins.status === 'loading') return null;
  if (plugins.status !== 'ready' || !serviceEnabled(service, plugins.data)) return <Navigate to="/tools" replace />;
  return service === 'feishu'
    ? <DirectoryScope area="sources" plugin="quiteer-plugin-feishu-tables">{(root, group) => <FeishuPage group={group} projectRoot={root} />}</DirectoryScope>
    : <LibraryHubPage section="lanhu" />;
}

export function App() {
  return (
    <HashRouter>
      <Routes>
        <Route element={<AppShell />}>
          <Route path="/" element={<WorkbenchPage />} />
          <Route path="/todos" element={<TodosPage />} />
          <Route path="/feishu" element={<ServicePage service="feishu" />} />
          <Route path="/lanhu" element={<ServicePage service="lanhu" />} />
          <Route path="/library" element={<LibraryHubPage />} />
          {(Object.keys(librarySections) as (keyof typeof librarySections)[]).map(section => (
            <Route key={section} path={`/library/${section}`} element={<LibraryHubPage section={section} />} />
          ))}
          <Route path="/tools" element={<ToolsHubPage />} />
          <Route path="/tools/ai-harness" element={<Navigate to="/settings?tab=harness" replace />} />
          <Route path="/tools/:id" element={<PluginDetailPage />} />
          <Route path="/monitor" element={<MonitorHubPage />} />
          <Route path="/settings" element={<SettingsPage />} />

          {/* Backward-compatible deep links into the 3 unified Hubs */}
          <Route path="/skills" element={<Navigate to="/tools?tab=skills" replace />} />
          <Route path="/workspaces" element={<Navigate to="/settings?tab=workspaces" replace />} />
          <Route path="/harness" element={<Navigate to="/settings?tab=harness" replace />} />
          <Route path="/history" element={<Navigate to="/monitor?tab=history" replace />} />
          <Route path="/devops" element={<Navigate to="/monitor?tab=devops" replace />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Route>
      </Routes>
      <Toaster position="bottom-right" richColors />
    </HashRouter>
  );
}

export default App;
