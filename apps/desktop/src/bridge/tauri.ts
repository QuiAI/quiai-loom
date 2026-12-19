import { convertFileSrc, invoke } from '@tauri-apps/api/core';
import type {
  AsyncState,
  DaemonHealth,
  DiagnosticsSummary,
  FeishuTaskItem,
  SourceItem,
  PluginItem,
  PortItem,
  TodoAttachmentItem,
  TodoGroup,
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

function requireProject(root: string): void {
  if (!root) throw new Error('请先选择工作区。');
}

async function invokeListResult(command: string, args: Record<string, unknown>): Promise<unknown[]> {
  const reply = record(await invokeJson(command, args));
  if (reply?.ok !== true || !Array.isArray(reply.result)) throw new Error('未收到本地服务确认。');
  return reply.result;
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


function mapTodoItem(item: unknown): TodoItem {
  const r = (item && typeof item === 'object' ? item : {}) as Record<string, unknown>;
  const rawAtts = Array.isArray(r.attachments) ? r.attachments : [];
  const attachments: TodoAttachmentItem[] = rawAtts
    .filter((a): a is Record<string, unknown> => Boolean(a && typeof a === 'object'))
    .map((a, idx) => {
      const previewPath = typeof a.previewPath === 'string' ? a.previewPath : undefined;
      const previewUrl =
        typeof a.previewUrl === 'string'
          ? a.previewUrl
          : previewPath
            ? convertFileSrc(previewPath)
            : undefined;
      return {
        id: typeof a.id === 'string' ? a.id : `att-${idx}`,
        name: typeof a.name === 'string' ? a.name : undefined,
        mimeType: typeof a.mimeType === 'string' ? a.mimeType : undefined,
        path: typeof a.path === 'string' ? a.path : undefined,
        previewPath,
        previewUrl,
      };
    });
  return {
    id: requiredString(r.id, '待办'),
    title: requiredString(r.title, '待办'),
    done: Boolean(r.done ?? r.completed ?? r.status === 'done'),
    source: typeof r.source === 'string' ? r.source : undefined,
    priority: typeof r.priority === 'string' ? r.priority : undefined,
    note: typeof r.note === 'string' ? r.note : undefined,
    contentHtml: typeof r.contentHtml === 'string' ? r.contentHtml : undefined,
    attachments: attachments.length > 0 ? attachments : undefined,
    createdAt: typeof r.createdAt === 'string' ? r.createdAt : undefined,
    revision:
      typeof r.revision === 'number' && Number.isSafeInteger(r.revision) && r.revision >= 0
        ? r.revision
        : undefined,
    status: typeof r.status === 'string' ? r.status : undefined,
  };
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
        data: list.map(mapTodoItem),
      };
    } catch (err) {
      return { status: 'error', error: errText(err) };
    }
  },

  async createTodo(
    projectRoot: string,
    payload: {
      creationKey: string;
      title: string;
      note: string;
      contentHtml: string;
      attachments?: Array<{ name: string; mimeType: string; dataBase64: string }>;
      priority: 'high' | 'normal';
    },
  ): Promise<void> {
    requireProject(projectRoot);
    const { attachments, ...rest } = payload;
    const attachmentsJson = attachments && attachments.length > 0 ? JSON.stringify(attachments) : null;
    const result = await invokeResult('create_todo', { projectRoot, ...rest, attachmentsJson });
    requiredString(result.id, '待办创建确认');
  },

  async queryAllTodos(): Promise<{ groups: TodoGroup[]; error?: string }> {
    const result = await invokeResult('query_all_todos', {});
    if (!Array.isArray(result.groups)) throw new Error('跨工作区待办返回结构无效');
    const groups: TodoGroup[] = result.groups.map((raw) => {
      const g = record(raw);
      if (!g || !Array.isArray(g.todos)) throw new Error('工作区待办返回结构无效');
      return {
        projectRoot: typeof g.projectRoot === 'string' ? g.projectRoot : '',
        workspace: typeof g.workspace === 'string' ? g.workspace : '未命名工作区',
        todos: g.todos.map(mapTodoItem),
        error: typeof g.error === 'string' ? g.error : undefined,
      };
    });
    const errors = groups.filter(g => g.error).map(g => `${g.workspace}：${g.error}`);
    if (typeof result.error === 'string' && result.error) errors.unshift(result.error);
    return { groups, error: errors.join('；') || (result.incomplete ? '部分工作区待办未能读取' : undefined) };
  },

  async editTodo(
    projectRoot: string,
    payload: {
      id: string;
      expectedRevision?: number;
      title: string;
      note: string;
      contentHtml: string;
      attachments?: Array<{ name: string; mimeType: string; dataBase64: string }>;
      keepAttachmentIds?: string[];
      priority: 'high' | 'normal';
    },
  ): Promise<void> {
    requireProject(projectRoot);
    const { attachments, keepAttachmentIds, ...rest } = payload;
    const attachmentsJson = attachments && attachments.length > 0 ? JSON.stringify(attachments) : null;
    const keepAttachmentIdsJson =
      keepAttachmentIds !== undefined ? JSON.stringify(keepAttachmentIds) : null;
    const result = await invokeResult('edit_todo', {
      projectRoot,
      ...rest,
      attachmentsJson,
      keepAttachmentIdsJson,
    });
    if (result.id !== payload.id) throw new Error('未收到待办编辑确认');
  },


  async toggleTodoStatus(projectRoot: string, id: string, done: boolean, revision?: number): Promise<void> {
    requireProject(projectRoot);
    if (revision === undefined) throw new Error('请刷新待办，取得当前修订号后再试。');
    const status = done ? 'done' : 'pending';
    const result = await invokeResult('edit_todo', { projectRoot, id, expectedRevision: revision, status });
    if (result.id !== id || result.status !== status) throw new Error('未收到待办更新确认。');
  },

  async removeTodo(projectRoot: string, id: string): Promise<void> {
    requireProject(projectRoot);
    const list = await invokeListResult('remove_todo', { projectRoot, id });
    if (list.some(item => record(item)?.id === id)) throw new Error('未收到待办移除确认。');
  },

  async querySources(projectRoot: string): Promise<AsyncState<SourceItem[]>> {
    try {
      const res = await invokeResult('query_sources', { projectRoot });
      if (!Array.isArray(res.sources)) throw new Error('资料源返回结构无效');
      if (!res.sources.length) return { status: 'empty', message: '尚未登记工作区资料源' };
      return { status: 'ready', data: res.sources.map((row: unknown) => {
        const item = record(row);
        return {
          alias: requiredString(item?.alias, '资料源'),
          kind: requiredString(item?.kind, '资料源'),
          url: requiredString(item?.url, '资料源'),
          purpose: typeof item?.purpose === 'string' ? item.purpose : undefined,
          libraryId: typeof item?.libraryId === 'string' ? item.libraryId : undefined,
        };
      }) };
    } catch (error) {
      return { status: 'error', error: errText(error) };
    }
  },

  async pullSource(projectRoot: string, alias: string, refresh = true): Promise<void> {
    requireProject(projectRoot);
    const result = await invokeResult('pull_workspace_source', { projectRoot, alias, refresh });
    if (!record(result.packet)) throw new Error('本地服务未返回资料任务包。');
  },

  async saveSource(projectRoot: string, source: { alias: string; kind: 'lanhu' | 'api-doc' | 'scenario'; url: string; purpose?: string }): Promise<void> {
    requireProject(projectRoot);
    const url = new URL(source.url);
    if (!['https:', 'http:'].includes(url.protocol)) throw new Error('资料链接必须使用 HTTP 或 HTTPS。');
    const list = await invokeListResult('save_workspace_source', {
      projectRoot,
      sourceJson: JSON.stringify({
        ...source, label: source.alias, caller: 'desktop', releaseVersion: 'unassigned',
        pluginId: source.kind === 'lanhu' ? 'quiteer-plugin-lanhu' : 'builtin-document',
      }),
    });
    if (!list.some(item => record(item)?.alias === source.alias && record(item)?.url === source.url)) {
      throw new Error('未收到资料源保存确认。');
    }
  },

  async removeSource(projectRoot: string, alias: string): Promise<void> {
    requireProject(projectRoot);
    const list = await invokeListResult('remove_workspace_source', { projectRoot, alias });
    if (list.some(item => record(item)?.alias === alias)) throw new Error('未收到资料源移除确认。');
  },

  async queryFeishuTasks(): Promise<AsyncState<FeishuTaskItem[]>> {
    try {
      const reply = record(await invokeJson('feishu_tasks_read', { action: 'list' }));
      const list = reply?.ok === true ? unwrapArray(reply.data, ['tasks', 'items']) : null;
      if (!list) throw new Error('飞书任务返回结构无效');
      if (!list.length) return { status: 'empty', message: '当前无飞书任务' };
      return { status: 'ready', data: list.map(row => {
        const item = record(row);
        if (item?.status !== 'open' && item?.status !== 'completed') throw new Error('飞书任务完成状态无效');
        return {
          guid: requiredString(item.task_guid, '飞书任务'),
          summary: requiredString(item.title, '飞书任务'),
          completed: item.status === 'completed',
          due: typeof record(item.due)?.timestamp === 'string' ? String(record(item.due)?.timestamp) : undefined,
        };
      }) };
    } catch (error) {
      return { status: 'error', error: errText(error) };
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
