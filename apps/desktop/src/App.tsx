import { HashRouter, Navigate, Route, Routes } from 'react-router-dom';
import { Toaster } from 'sonner';
import { AppShell } from '@/layout/AppShell';
import { LibraryHubPage } from '@/pages/LibraryHubPage';
import { MonitorHubPage } from '@/pages/MonitorHubPage';
import { PluginDetailPage } from '@/pages/PluginDetailPage';
import { SettingsPage } from '@/pages/SettingsPage';
import { TodosPage } from '@/pages/TodosPage';
import { ToolsHubPage } from '@/pages/ToolsHubPage';
import { WorkbenchPage } from '@/pages/WorkbenchPage';

export function App() {
  return (
    <HashRouter>
      <Routes>
        <Route element={<AppShell />}>
          <Route path="/" element={<WorkbenchPage />} />
          <Route path="/todos" element={<TodosPage />} />
          <Route path="/library" element={<LibraryHubPage />} />
          <Route path="/tools" element={<ToolsHubPage />} />
          <Route path="/tools/:id" element={<PluginDetailPage />} />
          <Route path="/monitor" element={<MonitorHubPage />} />
          <Route path="/settings" element={<SettingsPage />} />

          {/* Backward-compatible deep links into the 3 unified Hubs */}
          <Route path="/feishu" element={<Navigate to="/library?tab=feishu" replace />} />
          <Route path="/skills" element={<Navigate to="/tools?tab=skills" replace />} />
          <Route path="/harness" element={<Navigate to="/tools?tab=harness" replace />} />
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
