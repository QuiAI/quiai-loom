import { HashRouter, Navigate, Route, Routes } from 'react-router-dom';
import { Toaster } from 'sonner';
import { AppShell } from '@/layout/AppShell';
import { DevOpsPage } from '@/pages/DevOpsPage';
import { FeishuPage } from '@/pages/FeishuPage';
import { HarnessPage } from '@/pages/HarnessPage';
import { HistoryPage } from '@/pages/HistoryPage';
import { LanhuLibraryPage } from '@/pages/LanhuLibraryPage';
import { MonitorPage } from '@/pages/MonitorPage';
import { WorkbenchPage } from '@/pages/WorkbenchPage';
import { TodosPage } from '@/pages/TodosPage';
import { ToolsPage } from '@/pages/ToolsPage';
import { PluginDetailPage } from '@/pages/PluginDetailPage';
import { SettingsPage } from '@/pages/SettingsPage';
import { SkillsPage } from '@/pages/SkillsPage';

export function App() {
  return (
    <HashRouter>
      <Routes>
        <Route element={<AppShell />}>
          <Route path="/" element={<WorkbenchPage />} />
          <Route path="/todos" element={<TodosPage />} />
          <Route path="/library" element={<LanhuLibraryPage />} />
          <Route path="/skills" element={<SkillsPage />} />
          <Route path="/feishu" element={<FeishuPage />} />
          <Route path="/history" element={<HistoryPage />} />
          <Route path="/tools" element={<ToolsPage />} />
          <Route path="/tools/:id" element={<PluginDetailPage />} />
          <Route path="/harness" element={<HarnessPage />} />
          <Route path="/monitor" element={<MonitorPage />} />
          <Route path="/devops" element={<DevOpsPage />} />
          <Route path="/settings" element={<SettingsPage />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Route>
      </Routes>
      <Toaster position="bottom-right" richColors />
    </HashRouter>
  );
}

export default App;
