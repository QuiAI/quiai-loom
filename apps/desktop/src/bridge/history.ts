import type { DirectoryWorkspace, DirectoryWorkspaceEdit } from '@quiai/loom-protocol';
import { invoke } from '@tauri-apps/api/core';

export interface OperationEntry {
  id: string;
  action: string;
  pluginId?: string;
  project: string;
  target: string;
  at: number;
  caller: string;
  status: string;
  errorCode?: string;
  reason?: string;
  restorable: boolean;
  restoreUncertain?: boolean;
  parent?: string;
}

export interface HistoryListResult {
  items: OperationEntry[];
  total: number;
  page: number;
  unreadable?: string[];
}

export interface RestorePreviewResult {
  token: string;
  conflicts: number;
  targets: string[];
  kind: string;
  description?: string;
}

function ensureDesktop() {
  if (typeof window === 'undefined' || !('__TAURI_INTERNALS__' in window)) {
    throw new Error('请在 QuiAI Loom 桌面端查看本机操作记录。');
  }
}

export const historyBridge = {
  async request<T = unknown>(payload: {
    action: 'list' | 'workspace-graph' | 'monitored-workspaces' | 'source-workspace' | 'directory-workspaces' | 'recent-directories' | 'preview' | 'export-file' | 'restore' | 'remove';
    id?: string;
    project?: string;
    status?: string;
    pluginId?: string;
    search?: string;
    page?: number;
    token?: string;
    workspace?: DirectoryWorkspace; overview?: boolean;
    edit?: DirectoryWorkspaceEdit;
    expected?: DirectoryWorkspace[];
    confirmed?: boolean;
  }): Promise<T> {
    ensureDesktop();
    const raw = await invoke<string>('manage_operation_history', {
      request: JSON.stringify(payload),
    });
    return JSON.parse(raw) as T;
  },

  async revealExport(path: string): Promise<void> {
    ensureDesktop();
    await invoke('reveal_history_export', { path });
  },
};
