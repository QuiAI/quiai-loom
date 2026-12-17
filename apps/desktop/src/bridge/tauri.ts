import { invoke } from '@tauri-apps/api/core';
import type {
  AsyncState,
  DaemonHealth,
  DiagnosticsSummary,
  PluginItem,
  PortItem,
  TodoItem,
  WorktreeItem,
} from './types';

function errText(err: unknown): string {
  if (err instanceof Error) return err.message;
  return typeof err === 'string' ? err : JSON.stringify(err) ?? '本地服务响应异常';
}

function record(raw: unknown): Record<string, unknown> | undefined {
  return raw !== null && typeof raw === 'object' && !Array.isArray(raw)
    ? raw as Record<string, unknown>
    : undefined;
}

async function invokeJson(command: string, args?: Record<string, unknown>): Promise<unknown> {
  const raw = await invoke<unknown>(command, args);
  const value: unknown = typeof raw === 'string' ? JSON.parse(raw) : raw;
  const obj = record(value);
  if (obj?.ok === false) {
    const message = record(obj.error)?.message ?? obj.message ?? obj.error;
    throw new Error(typeof message === 'string' ? message : '本地服务请求失败');
  }
  return value;
}

async function invokeResult(command: string, args: Record<string, unknown>): Promise<Record<string, unknown>> {
  const reply = record(await invokeJson(command, args));
  const result = record(reply?.result);
  if (reply?.ok !== true || !result) throw new Error('本地服务返回结构无效');
  return result;
}

function requiredString(value: unknown, subject: string): string {
  if (typeof value !== 'string' || !value.trim()) throw new Error(subject + ' 返回结构无效');
  return value;
}

function requiredCount(value: unknown, subject: string): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) {
    throw new Error(subject + ' 返回结构无效');
  }
  return value;
}

function unwrapArray(raw: unknown, keys: string[]): unknown[] | null {
  if (Array.isArray(raw)) return raw;
  if (raw && typeof raw === 'object') {
    const obj = raw as Record<string, unknown>;
    for (const k of keys) {
      if (Array.isArray(obj[k])) return obj[k] as unknown[];
    }
    if (obj.result && typeof obj.result === 'object') {
      return unwrapArray(obj.result, keys);
    }
  }
  return null;
}

export const bridge = {
  async queryDaemonHealth(projectRoot: string): Promise<AsyncState<DaemonHealth>> {
    try {
      const obj = await invokeResult('query_daemon_health', { projectRoot });
      requiredString(obj.projectHash, 'Daemon');
      if (requiredCount(obj.pid, 'Daemon') === 0) throw new Error('Daemon 进程号无效');
      return {
        status: 'ready',
        data: {
          online: true,
          version: typeof obj.version === 'string' ? obj.version : undefined,
          endpoint: typeof obj.socketPath === 'string' ? obj.socketPath : undefined,
          raw: obj,
        },
      };
    } catch (err) {
      return { status: 'error', error: errText(err) };
    }
  },

  async queryTodos(projectRoot: string): Promise<AsyncState<TodoItem[]>> {
    try {
      const raw = await invokeResult('query_todos', { projectRoot });
      const list = unwrapArray(raw, ['todos']);
      if (!list) return { status: 'error', error: '待办返回结构无效' };
      if (list.length === 0) return { status: 'empty', message: '当前待办队列为空' };
      return {
        status: 'ready',
        data: list.map((item) => {
          const r = (item && typeof item === 'object' ? item : {}) as Record<string, unknown>;
          return {
            id: requiredString(r.id, '待办'),
            title: requiredString(r.title, '待办'),
            done: Boolean(r.done ?? r.completed ?? r.status === 'done'),
            source: typeof r.source === 'string' ? r.source : undefined,
            status: typeof r.status === 'string' ? r.status : undefined,
          };
        }),
      };
    } catch (err) {
      return { status: 'error', error: errText(err) };
    }
  },

  async queryDiagnostics(projectRoot: string, files: string[] = []): Promise<AsyncState<DiagnosticsSummary>> {
    try {
      const res = await invokeResult('query_diagnostics', { projectRoot, files });
      const summary = record(res.summary);
      if (typeof res.lintFailure === 'string' || typeof res.code === 'string') {
        throw new Error(String(res.lintFailure ?? res.code));
      }
      return {
        status: 'ready',
        data: {
          ok: true,
          compactText: typeof res.compactText === 'string' ? res.compactText : undefined,
          errorCount: requiredCount(summary?.errorCount, '诊断'),
          warningCount: requiredCount(summary?.warningCount, '诊断'),
          raw: res,
        },
      };
    } catch (err) {
      return { status: 'error', error: errText(err) };
    }
  },

  async triggerLint(projectRoot: string, files: string[] = []): Promise<void> {
    const result = await invokeResult('trigger_lint', { projectRoot, files });
    if (typeof result.lintFailure === 'string') throw new Error(result.lintFailure);
  },

  async queryTelemetry(projectRoot: string): Promise<AsyncState<Record<string, unknown>>> {
    try {
      const res = await invokeResult('query_telemetry', { projectRoot });
      if (Object.keys(res).length === 0) return { status: 'empty', message: '暂无遥测数据' };
      return { status: 'ready', data: res };
    } catch (err) {
      return { status: 'error', error: errText(err) };
    }
  },

  async discoverPlugins(): Promise<AsyncState<PluginItem[]>> {
    try {
      const list = await invokeJson('discover_external_plugins');
      if (!Array.isArray(list)) throw new Error('外部插件返回结构无效');
      if (list.length === 0) return { status: 'empty', message: '未发现已安装的外部插件' };
      return {
        status: 'ready',
        data: list.map((item) => {
          const r = (item && typeof item === 'object' ? item : {}) as Record<string, unknown>;
          return {
            id: requiredString(r.id, '插件'),
            name: requiredString(r.name ?? r.id, '插件'),
            version: typeof r.version === 'string' ? r.version : undefined,
            tier: r.tier === 'builtin' ? 'builtin' : 'external',
            enabled: typeof r.enabled === 'boolean' ? r.enabled : undefined,
            description: typeof r.description === 'string' ? r.description : undefined,
          };
        }),
      };
    } catch (err) {
      return { status: 'error', error: errText(err) };
    }
  },

  async scanPorts(projectRoot: string): Promise<AsyncState<PortItem[]>> {
    try {
      const raw = await invokeJson('scan_listening_ports', { projectRoot });
      const list = unwrapArray(raw, ['ports', 'items', 'data']);
      if (!list) return { status: 'error', error: '端口扫描返回结构无效' };
      if (list.length === 0) return { status: 'empty', message: '当前无监听端口' };
      return {
        status: 'ready',
        data: list.map((item) => {
          const r = (item && typeof item === 'object' ? item : {}) as Record<string, unknown>;
          return {
            port: requiredCount(r.port, '端口'),
            pid: r.pid !== undefined ? Number(r.pid) : undefined,
            process: typeof r.process === 'string' ? r.process : typeof r.command === 'string' ? r.command : undefined,
            address: typeof r.address === 'string' ? r.address : undefined,
          };
        }),
      };
    } catch (err) {
      return { status: 'error', error: errText(err) };
    }
  },

  async listWorktrees(projectRoot: string): Promise<AsyncState<WorktreeItem[]>> {
    try {
      const raw = await invokeJson('list_git_worktrees', { projectRoot });
      const list = unwrapArray(raw, ['worktrees', 'items', 'data']);
      if (!list) return { status: 'error', error: 'Worktree 返回结构无效' };
      if (list.length === 0) return { status: 'empty', message: '当前无 Git Worktree' };
      return {
        status: 'ready',
        data: list.map((item) => {
          const r = (item && typeof item === 'object' ? item : {}) as Record<string, unknown>;
          return {
            path: requiredString(r.path, 'Worktree'),
            branch: typeof r.branch === 'string' ? r.branch : undefined,
            head: typeof r.head === 'string' ? r.head : undefined,
          };
        }),
      };
    } catch (err) {
      return { status: 'error', error: errText(err) };
    }
  },

  async pickWorkspaceDirectory(initialDir?: string): Promise<string | null> {
    const res = record(await invokeJson('pick_workspace_directory', { initialDir: initialDir || null }));
    if (res?.cancelled === true) return null;
    if (res?.cancelled !== false) throw new Error('目录选择器返回结构无效');
    return requiredString(res.path, '目录选择器');
  },

  async startDaemon(projectRoot: string): Promise<void> {
    const result = record(await invokeJson('start_daemon', { projectRoot, background: false }));
    if (result?.started !== true && result?.alreadyRunning !== true) {
      throw new Error('本地服务没有确认启动');
    }
  },

  async stopDaemon(projectRoot: string): Promise<void> {
    const result = record(await invokeJson('stop_daemon', { projectRoot }));
    if (result?.stopped !== true) throw new Error('本地服务没有确认停止');
  },

  async getSettings(): Promise<Record<string, string>> {
    try {
      const settings = record(await invokeJson('db_get_all_settings')) ?? {};
      return Object.fromEntries(Object.entries(settings).filter(
        (entry): entry is [string, string] => typeof entry[1] === 'string',
      ));
    } catch {
      return {};
    }
  },

  async setSetting(key: string, value: string): Promise<void> {
    await invoke('db_set_setting', { key, value });
  },

  async openExternalUrl(url: string): Promise<void> {
    await invoke('open_source_url', { url });
  },
};
