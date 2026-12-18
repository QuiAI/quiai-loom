import { invoke } from '@tauri-apps/api/core';

export interface WorkspaceSourceItem {
  alias: string;
  url: string;
  kind?: string;
  label?: string;
  summary?: string;
  updatedAt?: number;
  lastPulledAt?: number;
}

export interface LanhuCatalogPage {
  stale?: boolean;
  title: string;
  url: string;
  playerUrl?: string;
  syncedAt?: number;
  charCount?: number;
  blank?: true;
  blankConfirmedBy?: 'user';
}

export interface LanhuFailedPage {
  title: string;
  url: string;
  error?: string;
}

export interface LanhuCatalogState {
  url: string;
  updatedAt: number;
  pages: LanhuCatalogPage[];
  history?: LanhuCatalogPage[];
  selectedUrls: string[];
  failedPages?: LanhuFailedPage[];
}

export interface LanhuCachedPage {
  screenshot?: string;
  title: string;
  url: string;
  body: string;
  blank?: true;
  blankConfirmedBy?: 'user';
  at: number;
  screenshotPath?: string;
}

export interface LanhuQueueState {
  running: boolean;
  cancelled: boolean;
  total: number;
  completed: number;
  skipped: number;
  currentTitle?: string;
  lastError?: string;
  startedAt?: number;
  failedPages?: LanhuFailedPage[];
}

export interface LanhuCatalogResponse {
  catalog?: LanhuCatalogState | null;
  queue?: LanhuQueueState | null;
  syncBlocked?: 'disabled' | 'circuit_open' | 'unavailable';
  page?: LanhuCachedPage | null;
  pulledCount?: number;
  nextPullAt?: number;
  serviceNextPullAt?: number;
  compactText: string;
}

export type LanhuCatalogAction =
  | 'get'
  | 'sync'
  | 'select'
  | 'pull'
  | 'refresh'
  | 'enqueue'
  | 'enqueue-refresh'
  | 'retry-failed'
  | 'confirm-blank'
  | 'cancel'
  | 'page';

function isTauri(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
}

export const sourcesBridge = {
  async querySources(projectRoot: string): Promise<WorkspaceSourceItem[]> {
    if (!isTauri() || !projectRoot) return [];
    const raw = await invoke<string>('query_sources', { projectRoot });
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed?.result?.sources) ? (parsed.result.sources as WorkspaceSourceItem[]) : [];
  },

  async saveSource(projectRoot: string, source: { alias: string; url: string; kind?: string; label?: string }) {
    if (!isTauri()) throw new Error('请在桌面端管理工作区资料源。');
    const raw = await invoke<string>('save_workspace_source', {
      projectRoot,
      sourceJson: JSON.stringify(source),
    });
    const parsed = JSON.parse(raw);
    if (parsed?.error) throw new Error(parsed.error.message ?? '保存资料源失败');
    return parsed?.result;
  },

  async removeSource(projectRoot: string, alias: string) {
    if (!isTauri()) throw new Error('请在桌面端移除资料源。');
    const raw = await invoke<string>('remove_workspace_source', { projectRoot, alias });
    const parsed = JSON.parse(raw);
    if (parsed?.error) throw new Error(parsed.error.message ?? '移除资料源失败');
  },

  async inspectDocument(
    projectRoot: string,
    alias: string,
    action: 'read' | 'refresh' | 'start' | 'finish' | 'status' | 'forget',
  ): Promise<{ compactText: string; nextPullAt?: number }> {
    if (!isTauri()) throw new Error('请在桌面端读取文档。');
    const raw =
      action === 'read' || action === 'refresh'
        ? await invoke<string>('pull_workspace_source', { projectRoot, alias, refresh: action === 'refresh' })
        : await invoke<string>('workspace_document_login', { projectRoot, alias, action });
    const response = JSON.parse(raw);
    if (response.error || typeof response.result?.compactText !== 'string') {
      throw new Error(response.error?.message ?? '未收到文档读取结果');
    }
    return response.result as { compactText: string; nextPullAt?: number };
  },

  async manageLanhuCatalog(
    projectRoot: string,
    alias: string,
    action: LanhuCatalogAction,
    opts?: { selectedUrls?: string[]; pageUrl?: string },
  ): Promise<LanhuCatalogResponse> {
    if (!isTauri()) throw new Error('请在桌面端操作蓝湖目录。');
    const raw = await invoke<string>('manage_lanhu_catalog', {
      projectRoot,
      alias,
      action,
      selectedUrls: opts?.selectedUrls ?? null,
      pageUrl: opts?.pageUrl ?? null,
      schedule: null,
    });
    const response = JSON.parse(raw);
    if (response.error || !response.result) {
      throw new Error(response.error?.message ?? '蓝湖目录操作失败');
    }
    return response.result as LanhuCatalogResponse;
  },

  async openUrl(url: string): Promise<void> {
    if (!isTauri()) {
      window.open(url, '_blank', 'noopener,noreferrer');
      return;
    }
    await invoke('open_source_url', { url });
  },
};
