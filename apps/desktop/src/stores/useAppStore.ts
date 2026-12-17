import { create } from 'zustand';
import { bridge } from '@/bridge/tauri';
import type {
  AsyncState,
  DaemonHealth,
  DiagnosticsSummary,
  FeishuTaskItem,
  SourceItem,
  PluginItem,
  PortItem,
  TodoItem,
  WorktreeItem,
} from '@/bridge/types';

type Theme = 'dark' | 'light';

interface AppState {
  theme: Theme;
  workspaceName: string;
  projectRoot: string;
  daemon: AsyncState<DaemonHealth>;
  todos: AsyncState<TodoItem[]>;
  sources: AsyncState<SourceItem[]>;
  feishuTasks: AsyncState<FeishuTaskItem[]>;
  diagnostics: AsyncState<DiagnosticsSummary>;
  telemetry: AsyncState<Record<string, unknown>>;
  plugins: AsyncState<PluginItem[]>;
  ports: AsyncState<PortItem[]>;
  worktrees: AsyncState<WorktreeItem[]>;
  init: () => Promise<void>;
  toggleTheme: () => void;
  setWorkspace: (name: string, root: string) => void;
  refreshAll: () => Promise<void>;
  refreshTodos: () => Promise<void>;
  refreshSources: () => Promise<void>;
  refreshFeishuTasks: () => Promise<void>;
}

function applyTheme(theme: Theme) {
  document.documentElement.classList.toggle('dark', theme === 'dark');
  try {
    localStorage.setItem('loom.theme', theme);
  } catch {}
}

let refreshGeneration = 0;
let todoGeneration = 0;
let sourceGeneration = 0;

export const useAppStore = create<AppState>((set, get) => ({
  theme: 'dark',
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
    const settings = await bridge.getSettings();
    let localTheme: string | null = null;
    try { localTheme = localStorage.getItem('loom.theme'); } catch {}
    const savedTheme = (settings.theme ?? localTheme) === 'light' ? 'light' : 'dark';
    applyTheme(savedTheme);
    set({ theme: savedTheme });
    await get().refreshAll();
  },

  toggleTheme: () => {
    const next: Theme = get().theme === 'dark' ? 'light' : 'dark';
    applyTheme(next);
    set({ theme: next });
    void bridge.setSetting('theme', next).catch(() => {});
  },

  setWorkspace: (workspaceName, projectRoot) => {
    set({ workspaceName, projectRoot });
    void get().refreshAll();
  },

  refreshTodos: async () => {
    const root = get().projectRoot;
    if (!root) return;
    const generation = ++todoGeneration;
    set({ todos: { status: 'loading' } });
    const todos = await bridge.queryTodos(root);
    if (get().projectRoot === root && todoGeneration === generation) set({ todos });
  },

  refreshSources: async () => {
    const root = get().projectRoot;
    if (!root) return;
    const generation = ++sourceGeneration;
    set({ sources: { status: 'loading' } });
    const sources = await bridge.querySources(root);
    if (get().projectRoot === root && sourceGeneration === generation) set({ sources });
  },

  refreshFeishuTasks: async () => {
    if (get().feishuTasks.status === 'loading') return;
    set({ feishuTasks: { status: 'loading' } });
    set({ feishuTasks: await bridge.queryFeishuTasks() });
  },

  refreshAll: async () => {
    const root = get().projectRoot;
    const generation = ++refreshGeneration;
    if (!root) {
      set({ plugins: { status: 'loading' } });
      const plugins = await bridge.discoverPlugins();
      if (generation === refreshGeneration) set({ plugins });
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
    const [daemon, diagnostics, telemetry, plugins, ports, worktrees] = await Promise.all([
      bridge.queryDaemonHealth(root),
      bridge.queryDiagnostics(root),
      bridge.queryTelemetry(root),
      bridge.discoverPlugins(),
      bridge.scanPorts(root),
      bridge.listWorktrees(root),
      get().refreshTodos(),
      get().refreshSources(),
    ]);
    if (generation === refreshGeneration) {
      set({ daemon, diagnostics, telemetry, plugins, ports, worktrees });
    }
  },
}));
