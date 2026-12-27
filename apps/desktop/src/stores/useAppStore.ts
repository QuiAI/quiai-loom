import type { DirectoryWorkspace } from '@quiai/loom-protocol';
import { scanEnabled } from './pluginHealth';
import type { Service } from '@/lib/sourceSections';
import { create } from 'zustand';
import { pluginsBridge, type MarketplacePlugin } from '@/bridge/plugins';
import { bridge } from '@/bridge/tauri';
import type { AsyncState, DaemonHealth, TodoItem } from '@/bridge/types';
import { directoryKey, pluginDirectory, type PluginDirectories } from '@/lib/pluginDirectories';

type Theme = 'dark' | 'light';

interface AppState {
  pinnedServices: Record<Service, boolean>;
  savingPin: boolean;
  setServicePinned: (service: Service, pinned: boolean) => Promise<void>;
  theme: Theme;
  directories: PluginDirectories;
  workspaces: Record<string, DirectoryWorkspace | undefined>;
  selectWorkspace: (id: string, group?: DirectoryWorkspace, service?: string) => Promise<void>;
  daemon: AsyncState<DaemonHealth>;
  todos: AsyncState<TodoItem[]>;
  plugins: AsyncState<MarketplacePlugin[]>;
  init: () => Promise<void>;
  toggleTheme: () => void;
  refreshAll: () => Promise<void>;
  refreshTodos: () => Promise<void>;
  refreshPlugins: (fresh?: boolean) => Promise<void>;
}

function applyTheme(theme: Theme) {
  document.documentElement.classList.toggle('dark', theme === 'dark');
  try {
    localStorage.setItem('loom.theme', theme);
  } catch {}
}

let refreshGeneration = 0;
let todoGeneration = 0;
let pluginsGeneration = 0;

export function usePluginDirectory(id: string) {
  return useAppStore(state => pluginDirectory(state.directories, id));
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
  directories: {},
  workspaces: {},
  daemon: { status: 'idle' },
  todos: { status: 'idle' },
  plugins: { status: 'idle' },
  init: async () => {
    const settings = await bridge.getSettings();
    let localTheme: string | null = null;
    try { localTheme = localStorage.getItem('loom.theme'); } catch {}
    const savedTheme: Theme = (settings.theme ?? localTheme) === 'light' ? 'light' : 'dark';
    applyTheme(savedTheme);

    set({
      pinnedServices: {
        feishu: settings['sidebar.feishu'] !== 'false',
        lanhu: settings['sidebar.lanhu'] !== 'false',
      },
      theme: savedTheme,

    });

    await get().refreshAll();
  },

  toggleTheme: () => {
    const next: Theme = get().theme === 'dark' ? 'light' : 'dark';
    applyTheme(next);
    set({ theme: next });
    void bridge.setSetting('theme', next).catch(() => {});
  },

  selectWorkspace: async (id, group, service) => {
    const key = directoryKey(id);
    // Legacy per-project endpoints may only run for an unambiguous scope.
    const value = service ?? (group?.folders.length === 1 ? group.folders[0] : '');
    set(state => ({
      workspaces: { ...state.workspaces, [key]: group },
      directories: { ...state.directories, [key]: value },
    }));
    await get().refreshPlugins(true);
  },

  refreshTodos: async () => {
    const generation = ++todoGeneration;
    if (get().todos.status !== 'ready') set({ todos: { status: 'loading' } });
    const todos = await bridge.queryTodos();
    if (todoGeneration === generation) set({ todos });
  },

  refreshPlugins: async (fresh = false) => {
    const { directories } = get();
    const generation = ++pluginsGeneration;
    if (get().plugins.status !== 'ready') set({ plugins: { status: 'loading' } });
    const plugins = await pluginsBridge.list('');
    if (plugins.status === 'ready') {
      // AI integration is managed in Settings, independently of marketplace switches.
      plugins.data = plugins.data.filter(plugin => plugin.id !== 'ai-harness');
      // A directory may serve several plugins. Read it once and only adopt the requested rows.
      const roots = new Set(plugins.data.map(p => pluginDirectory(directories, p.id)).filter(Boolean));
      const lists = new Map(await Promise.all([...roots].map(async root =>
        [root, await pluginsBridge.list(root)] as const)));
      plugins.data = plugins.data.map(plugin => {
        const root = pluginDirectory(directories, plugin.id);
        if (!root) return plugin;
        const local = lists.get(root);
        const match = local?.status === 'ready' && local.data.find(p => p.id === plugin.id);
        return match || { ...plugin, enabled: false, directoryError: local?.status === 'error' ? local.error : '未能加载插件目录' };
      });
    }
    if (pluginsGeneration !== generation) return;
    set({ plugins });
    scanEnabled(directories, plugins.status === 'ready' ? plugins.data : [], fresh);
  },

  refreshAll: async () => {
    const generation = ++refreshGeneration;
    await Promise.all([get().refreshPlugins(true), get().refreshTodos()]);
    const daemon = await bridge.queryDaemonHealth('');
    if (generation === refreshGeneration) set({ daemon });
  },
}));
