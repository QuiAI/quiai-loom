import { HashRouter, Route, Routes } from 'react-router-dom';
import { Toaster } from 'sonner';
import { AppShell } from '@/layout/AppShell';
import { FeishuPage } from '@/pages/FeishuPage';
import { HistoryPage } from '@/pages/HistoryPage';
import { LanhuLibraryPage } from '@/pages/LanhuLibraryPage';
import { PluginDetailPage } from '@/pages/PluginDetailPage';
import { SkillsPage } from '@/pages/SkillsPage';
import {
  MonitorPage,
  SettingsPage,
  TodosPage,
  ToolsPage,
  WorkbenchPage,
} from '@/pages/Pages';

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
          <Route path="/monitor" element={<MonitorPage />} />
          <Route path="/settings" element={<SettingsPage />} />
        </Route>
      </Routes>
      <Toaster position="bottom-right" richColors />
    </HashRouter>
  );
}
