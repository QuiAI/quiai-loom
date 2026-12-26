import type { LibrarySource } from '@quiai/loom-protocol';
import { invoke } from '@tauri-apps/api/core';

export type WorkspaceSourceKind = 'lanhu' | 'feishu-table' | 'mastergo' | 'api-doc' | 'scenario' | 'custom';

export interface WorkspaceSourceItem {
  alias: string;
  pluginId?: string;
  url: string;
  kind?: WorkspaceSourceKind | string;
  label?: string;
  purpose?: string;
  summary?: string;
  updatedAt?: number;
  lastPulledAt?: number;
}

export interface LibrarySourceEntry {
  pluginId?: string;
  id: string;
  revision: number;
  alias: string;
  label: string;
  kind: string;
  url: string;
  purpose?: string;
}

export interface LanhuSchedule {
  enabled: boolean;
  minutes: number;
  running?: boolean;
  nextRunAt?: number;
  lastRunAt?: number;
  lastError?: string;
}

export interface LanhuScheduleInput {
  enabled: boolean;
  minutes: number;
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
  cacheWarning?: string;
  schedule?: LanhuSchedule;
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
  | 'schedule'
  | 'pause-schedules'
  | 'resume-schedules'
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
    if (!parsed?.ok || !Array.isArray(parsed.result?.sources)) throw new Error(parsed?.error?.message ?? '项目目录资料源读取失败');
    return parsed.result.sources;
  },

  async listGlobalSources(): Promise<LibrarySourceEntry[]> {
    if (!isTauri()) return [];
    const raw = await invoke<string>('global_sources', {
      requestJson: JSON.stringify({ action: 'list', all: true }),
    });
    const reply = JSON.parse(raw);
    if (!reply?.ok || !Array.isArray(reply.result?.entries)) throw new Error(reply?.error?.message ?? '全局资料源读取失败');
    return reply.result.entries.map(({ id, revision, source }: LibrarySource) => ({ ...source, id, revision }));
  },

  async saveSource(
    projectRoot: string,
    source: { alias: string; url: string; kind: Exclude<WorkspaceSourceKind, 'custom'>; label?: string; purpose?: string },
  ) {
    if (!isTauri()) throw new Error('请在桌面端管理资料源。');
    const pluginId = {
      lanhu: 'quiteer-plugin-lanhu',
      'feishu-table': 'quiteer-plugin-feishu-tables',
      mastergo: 'quiteer-plugin-mastergo',
      'api-doc': 'builtin-document',
      scenario: 'builtin-document',
    }[source.kind];
    if (!projectRoot) {
      const raw = await invoke<string>('global_sources', {
        requestJson: JSON.stringify({ action: 'save', entry: {
          source: { ...source, label: source.label || source.alias, pluginId, releaseVersion: 'unassigned' },
          global: true, projects: [], groups: [], agentProjects: [], agentGroups: [],
        } }),
      });
      const reply = JSON.parse(raw);
      const entry = reply?.result?.entries?.[0];
      if (!reply.ok || !entry?.id) throw new Error(reply.error?.message ?? '未收到资料源保存确认');
      return String(entry.id);
    }
    const raw = await invoke<string>('save_workspace_source', {
      projectRoot,
      sourceJson: JSON.stringify({
        ...source, label: source.label || source.alias, pluginId, caller: 'desktop', releaseVersion: 'unassigned',
      }),
    });
    const parsed = JSON.parse(raw);
    if (!parsed?.ok || !Array.isArray(parsed.result) || !parsed.result.some((item: WorkspaceSourceItem) =>
      item.alias === source.alias && item.url === source.url && item.kind === source.kind)) {
      throw new Error(parsed?.error?.message ?? '未收到资料源保存确认');
    }
  },

  async removeGlobalSource({ id, revision }: LibrarySourceEntry) {
    const raw = await invoke<string>('global_sources', {
      requestJson: JSON.stringify({ action: 'remove', id, revision, confirmed: true }),
    });
    const reply = JSON.parse(raw);
    if (!reply?.ok) throw new Error(reply?.error?.message ?? '未收到资料源移除确认');
  },

  async removeSource(projectRoot: string, alias: string) {
    if (!isTauri()) throw new Error('请在桌面端移除资料源。');
    const raw = await invoke<string>('remove_workspace_source', { projectRoot, alias });
    const parsed = JSON.parse(raw);
    if (!parsed?.ok || !Array.isArray(parsed.result) || parsed.result.some((item: WorkspaceSourceItem) => item.alias === alias)) {
      throw new Error(parsed?.error?.message ?? '未收到资料源移除确认');
    }
  },

  async inspectGlobalDocument(entry: LibrarySourceEntry, action: 'read' | 'refresh' | 'start' | 'finish' | 'forget') {
    const raw = await invoke<string>('global_sources', {
      requestJson: JSON.stringify({ action: 'inspect', id: entry.id, revision: entry.revision,
        op: action === 'refresh' ? 'read' : action, confirmed: action === 'forget' }),
    });
    const response = JSON.parse(raw);
    if (!response.ok || typeof response.result?.compactText !== 'string') throw new Error(response.error?.message ?? '未收到文档读取结果');
    return response.result as { compactText: string };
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
    opts?: { selectedUrls?: string[]; pageUrl?: string; schedule?: LanhuScheduleInput },
  ): Promise<LanhuCatalogResponse> {
    if (!isTauri()) throw new Error('请在桌面端操作蓝湖目录。');
    const raw = await invoke<string>('manage_lanhu_catalog', {
      projectRoot,
      alias,
      action,
      selectedUrls: opts?.selectedUrls ?? null,
      pageUrl: opts?.pageUrl ?? null,
      schedule: opts?.schedule ?? null,
    });
    const response = JSON.parse(raw);
    if (response.error || !response.result) {
      throw new Error(response.error?.message ?? '蓝湖目录操作失败');
    }
    return response.result as LanhuCatalogResponse;
  },

  async inspectGlobalLanhu(
    entry: LibrarySourceEntry,
    op: LanhuCatalogAction,
    opts?: { selectedUrls?: string[]; pageUrl?: string; schedule?: LanhuScheduleInput },
  ): Promise<LanhuCatalogResponse> {
    if (!isTauri()) throw new Error('请在桌面端操作全局蓝湖资料源。');
    const raw = await invoke<string>('global_sources', {
      requestJson: JSON.stringify({
        action: 'inspect',
        id: entry.id,
        revision: entry.revision,
        op,
        ...opts,
      }),
    });
    const reply = JSON.parse(raw);
    if (reply?.ok !== true || !reply.result) {
      throw new Error(reply?.error?.message ?? '全局蓝湖资料操作失败');
    }
    return reply.result as LanhuCatalogResponse;
  },

  async openUrl(url: string): Promise<void> {
    if (!isTauri()) {
      window.open(url, '_blank', 'noopener,noreferrer');
      return;
    }
    await invoke('open_source_url', { url });
  },
};
