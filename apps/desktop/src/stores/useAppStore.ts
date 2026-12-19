import { scanEnabled } from './pluginHealth';
import type { Service } from '@/lib/sourceSections';
import { create } from 'zustand';
import { pluginsBridge, type MarketplacePlugin } from '@/bridge/plugins';
import { bridge } from '@/bridge/tauri';
import type {
  AsyncState,
  DaemonHealth,
  DiagnosticsSummary,
  FeishuTaskItem,
  PortItem,
  SourceItem,
  TodoItem,
  WorktreeItem,
} from '@/bridge/types';
import {
  loadWorkspacesRegistry,
  pickAndAddWorkspace,
  pickAndAddWorkspaceFolder,
  removeWorkspaceFolderFromRegistry,
  removeWorkspaceFromRegistry,
  renameWorkspaceInRegistry,
  setPrimaryWorkspaceFolderInRegistry,
  type RegisteredWorkspace,
} from '@/bridge/workspaces';

type Theme = 'dark' | 'light';

interface AppState {
  pinnedServices: Record<Service, boolean>;
  savingPin: boolean;
  setServicePinned: (service: Service, pinned: boolean) => Promise<void>;
  theme: Theme;
  workspaces: RegisteredWorkspace[];
  activeWorkspaceId: string | null;
  workspaceName: string;
  projectRoot: string;
  daemon: AsyncState<DaemonHealth>;
  todos: AsyncState<TodoItem[]>;
  sources: AsyncState<SourceItem[]>;
  feishuTasks: AsyncState<FeishuTaskItem[]>;
  diagnostics: AsyncState<DiagnosticsSummary>;
  telemetry: AsyncState<Record<string, unknown>>;
  plugins: AsyncState<MarketplacePlugin[]>;
  ports: AsyncState<PortItem[]>;
  worktrees: AsyncState<WorktreeItem[]>;
  init: () => Promise<void>;
  toggleTheme: () => void;
  selectWorkspace: (ws: RegisteredWorkspace) => void;
  addWorkspace: () => Promise<RegisteredWorkspace | null>;
  renameWorkspace: (id: string, nextName: string) => Promise<void>;
  removeWorkspace: (id: string) => Promise<void>;
  addWorkspaceFolder: (id: string) => Promise<string | null>;
  removeWorkspaceFolder: (id: string, folderPath: string) => Promise<void>;
  setPrimaryWorkspaceFolder: (id: string, folderPath: string) => Promise<void>;
  refreshAll: () => Promise<void>;
  refreshTodos: () => Promise<void>;
  refreshSources: () => Promise<void>;
  refreshPlugins: (fresh?: boolean) => Promise<void>;
  refreshFeishuTasks: () => Promise<void>;
}

function applyTheme(theme: Theme) {
  document.documentElement.classList.toggle('dark', theme === 'dark');
  try {
    localStorage.setItem('loom.theme', theme);
  } catch {}
}

// A slower response from a previous workspace must never overwrite the current one.
let refreshGeneration = 0;
let todoGeneration = 0;
let sourceGeneration = 0;
let pluginsGeneration = 0;

const daemonStartInFlight = new Map<string, Promise<void>>();

async function ensureDaemonReady(root: string): Promise<AsyncState<DaemonHealth>> {
  const initial = await bridge.queryDaemonHealth(root);
  if (initial.status === 'ready') return initial;
  try {
    let pending = daemonStartInFlight.get(root);
    if (!pending) {
      pending = bridge.startDaemon(root).finally(() => {
        daemonStartInFlight.delete(root);
      });
      daemonStartInFlight.set(root, pending);
    }
    await pending;
    return await bridge.queryDaemonHealth(root);
  } catch {
    return initial;
  }
}

export const useAppStore = create<AppState>((set, get) => ({
  pinnedServices: { feishu: true, lanhu: true },
  savingPin: false,
  setServicePinned: async (service, pinned) => {
    set({ savingPin: true });
    try {
      await bridge.setSetting(`sidebar.${service}`, String(pinned));
      set({ pinnedServices: { ...get().pinnedServices, [service]: pinned } });
    } finally {
      set({ savingPin: false });
    }
  },
  theme: 'dark',
  workspaces: [],
  activeWorkspaceId: null,
  workspaceName: '选择工作区',
  projectRoot: '',
  daemon: { status: 'idle' },
  todos: { status: 'idle' },
  sources: { status: 'idle' },
  feishuTasks: { status: 'idle' },
  diagnostics: { status: 'idle' },
  telemetry: { status: 'idle' },
  plugins: { status: 'idle' },
  ports: { status: 'idle' },
  worktrees: { status: 'idle' },

  init: async () => {
    const [settings, workspaces] = await Promise.all([
      bridge.getSettings(),
      loadWorkspacesRegistry().catch(() => [] as RegisteredWorkspace[]),
    ]);
    let localTheme: string | null = null;
    try { localTheme = localStorage.getItem('loom.theme'); } catch {}
    const savedTheme: Theme = (settings.theme ?? localTheme) === 'light' ? 'light' : 'dark';
    applyTheme(savedTheme);

    const savedWsId = settings.activeWorkspaceId || settings.active_workspace_id;
    const active =
      workspaces.find((w) => w.id === savedWsId) ??
      workspaces[0] ??
      null;

    set({
      pinnedServices: {
        feishu: settings['sidebar.feishu'] !== 'false',
        lanhu: settings['sidebar.lanhu'] !== 'false',
      },
      theme: savedTheme,
      workspaces,
      activeWorkspaceId: active?.id ?? null,
      workspaceName: active?.name ?? '选择工作区',
      projectRoot: active?.path ?? '',
    });

    await get().refreshAll();
  },

  toggleTheme: () => {
    const next: Theme = get().theme === 'dark' ? 'light' : 'dark';
    applyTheme(next);
    set({ theme: next });
    void bridge.setSetting('theme', next).catch(() => {});
  },

  selectWorkspace: (ws) => {
    set({
      activeWorkspaceId: ws.id,
      workspaceName: ws.name,
      projectRoot: ws.path,
    });
    void bridge.setSetting('activeWorkspaceId', ws.id).catch(() => {});
    void get().refreshAll();
  },

  addWorkspace: async () => {
    const { added, list } = await pickAndAddWorkspace(get().workspaces, get().projectRoot);
    set({ workspaces: list });
    if (added) {
      get().selectWorkspace(added);
      return added;
    }
    return null;
  },

  renameWorkspace: async (id, nextName) => {
    const list = await renameWorkspaceInRegistry(get().workspaces, id, nextName);
    const active = list.find((w) => w.id === get().activeWorkspaceId);
    set({
      workspaces: list,
      ...(active ? { workspaceName: active.name } : {}),
    });
  },

  removeWorkspace: async (id) => {
    const wasActive = get().activeWorkspaceId === id;
    const list = await removeWorkspaceFromRegistry(get().workspaces, id);
    set({ workspaces: list });
    if (wasActive) {
      const fallback = list[0];
      if (fallback) {
        get().selectWorkspace(fallback);
      } else {
        set({ activeWorkspaceId: null, workspaceName: '', projectRoot: '' });
        void bridge.setSetting('activeWorkspaceId', '').catch(() => {});
        void get().refreshAll();
      }
    }
  },

  addWorkspaceFolder: async (id) => {
    const target = get().workspaces.find((w) => w.id === id);
    const { addedFolder, list } = await pickAndAddWorkspaceFolder(
      get().workspaces,
      id,
      target?.path || get().projectRoot,
    );
    set({ workspaces: list });
    return addedFolder ?? null;
  },

  removeWorkspaceFolder: async (id, folderPath) => {
    const list = await removeWorkspaceFolderFromRegistry(get().workspaces, id, folderPath);
    const updated = list.find((w) => w.id === id);
    set({ workspaces: list });
    if (updated && get().activeWorkspaceId === id && updated.path !== get().projectRoot) {
      get().selectWorkspace(updated);
    }
  },

  setPrimaryWorkspaceFolder: async (id, folderPath) => {
    const list = await setPrimaryWorkspaceFolderInRegistry(get().workspaces, id, folderPath);
    const updated = list.find((w) => w.id === id);
    set({ workspaces: list });
    if (updated && get().activeWorkspaceId === id) {
      get().selectWorkspace(updated);
    }
  },

  refreshTodos: async () => {
    const root = get().projectRoot;
    const generation = ++todoGeneration;
    set({ todos: { status: 'loading' } });
    const todos = await bridge.queryTodos(root);
    if (get().projectRoot === root && todoGeneration === generation) set({ todos });
  },

  refreshSources: async () => {
    const root = get().projectRoot;
    if (!root) {
      set({ sources: { status: 'empty', message: '请先在左侧选择工作区' } });
      return;
    }
    const generation = ++sourceGeneration;
    set({ sources: { status: 'loading' } });
    const sources = await bridge.querySources(root);
    if (get().projectRoot === root && sourceGeneration === generation) set({ sources });
  },

  refreshPlugins: async (fresh = false) => {
    const root = get().projectRoot;
    const generation = ++pluginsGeneration;
    set({ plugins: { status: 'loading' } });
    const plugins = await pluginsBridge.list(root);
    // The desktop Sentry page always controls the global connection.
    if (root && plugins.status === 'ready' && plugins.data.some(p => p.id === 'sentry-observability')) {
      const global = await pluginsBridge.list('');
      const sentry = global.status === 'ready' && global.data.find(p => p.id === 'sentry-observability');
      if (sentry) plugins.data = plugins.data.map(p => p.id === sentry.id ? sentry : p);
    }
    if (get().projectRoot !== root || pluginsGeneration !== generation) return;
    set({ plugins });
    if (plugins.status === 'ready') scanEnabled(root, plugins.data, fresh);
  },

  refreshFeishuTasks: async () => {
    if (get().feishuTasks.status === 'loading') return;
    set({ feishuTasks: { status: 'loading' } });
    set({ feishuTasks: await bridge.queryFeishuTasks() });
  },

  refreshAll: async () => {
    const root = get().projectRoot;
    const generation = ++refreshGeneration;
    ++pluginsGeneration;
    scanEnabled(root, [], true);
    if (!root) {
      set({
        daemon: { status: 'empty', message: '未选择工作区' },
        sources: { status: 'empty', message: '请先在左侧选择工作区' },
        diagnostics: { status: 'empty', message: '请先选择工作区' },
        telemetry: { status: 'empty', message: '请先选择工作区' },
        worktrees: { status: 'empty', message: '请先选择工作区' },
        plugins: { status: 'loading' },
        ports: { status: 'loading' },
      });
      const [todos, ports] = await Promise.all([
        bridge.queryTodos(''),
        bridge.scanPorts(''),
        get().refreshPlugins(true),
      ]);
      if (generation === refreshGeneration) set({ todos, ports });
      return;
    }
    set({
      daemon: { status: 'loading' },
      diagnostics: { status: 'loading' },
      telemetry: { status: 'loading' },
      plugins: { status: 'loading' },
      ports: { status: 'loading' },
      worktrees: { status: 'loading' },
    });
    const daemon = await ensureDaemonReady(root);
    if (get().projectRoot !== root || generation !== refreshGeneration) return;
    set({ daemon });
    const [diagnostics, telemetry, ports, worktrees] = await Promise.all([
      bridge.queryDiagnostics(root),
      bridge.queryTelemetry(root),
      bridge.scanPorts(root),
      bridge.listWorktrees(root),
      get().refreshPlugins(true),
      get().refreshTodos(),
      get().refreshSources(),
    ]);
    if (get().projectRoot === root && generation === refreshGeneration) {
      set({ daemon, diagnostics, telemetry, ports, worktrees });
    }
  },
}));
