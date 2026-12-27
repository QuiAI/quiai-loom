import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { toast } from 'sonner';
import { opsBridge } from './bridge/ops';
import { App } from './App';
import './index.css';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);

// Run once per desktop launch, outside React's repeated development effects.
if ('__TAURI_INTERNALS__' in window) {
  void opsBridge.startHarness().then(report => {
    if (report.errors.length) toast.warning('部分客户端未能自动接入，请在「设置 → AI 接入」查看详情。');
  }).catch(err => toast.error('AI 自动接入失败：' + (err instanceof Error ? err.message : String(err))));
}
