import lockfile from 'proper-lockfile';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type {
  AgentCaller,
  IpcMethod,
  DaemonHealthResult,
} from '@quiai/loom-protocol';
import { inspectProjectContext } from '../context/project-context.js';
import { feishuTaskMethods, PluginError, type FeishuTaskOperation, type FeishuTaskResult } from '@quiai/loom-protocol';
import { IpcServer } from '../ipc/server.js';
import { FEISHU_PLUGIN_ID, openWorkspaceFeishuTaskRequest } from '../plugins/feishu-adapter.js';
import { PluginMarket, pluginFailure } from '../plugins/market.js';
import { buildPluginGate, gateDirective } from '../plugins/gate.js';
import { TelemetryTracker } from '../telemetry/tracker.js';
import { analyzeFileImpact } from '../tools/file-impact.js';
import { checkIpcBridge } from '../tools/ipc-bridge.js';
import { getTaskPacket, listTaskPackets, manageTaskVersion } from '../tools/task-packet.js';
import { addWorkspaceTodo, deleteWorkspaceTodo, editWorkspaceTodo, formatTodosCompact, listWorkspaceTodos, resolveTodoWorkspace, updateWorkspaceTodoStatus, type TodoAttachmentInput, type TodoPriority, type TodoStatus } from '../tools/todos.js';
import { generateRepoMap, readCodeSkeleton } from '../tools/repo-map.js';
import { parsePorcelainV1Z } from '../tools/git-porcelain.js';
import { generateReleaseNotes } from '../tools/release-notes.js';
import { closeDocumentLogins, type LoginAction } from '../tools/document-session.js';
import { promptSource, sourceCatalog } from '../tools/source-awareness.js';
import { createLanhuScheduler, handleGlobalSources, deleteConfiguredSource, formatSourcesCompact, manageDocumentLogin, manageLanhuCatalog, listConfiguredSources, listLocalSources, pullConfiguredSource, reportBackConfiguredSource, reportBackParams, saveConfiguredSource, type ConfiguredDataSource } from '../tools/sources-registry.js';
import { listAllTodos } from '../tools/all-todos.js';
import { isGlobalServiceRoot, ShadowWorkspace } from '../workspace/shadow-workspace.js';
import { projectContext, traceOperation } from '../../runtime/operation-history.mjs';

// Prefer the installed/bundled shadow-check path on disk so agents do not need it on PATH.
function cliCommand(): string {
  try {
    const state = JSON.parse(fs.readFileSync(
      path.join(os.homedir(), '.config', 'quiteer-loom', 'harness', 'state.json'), 'utf8')) as { binary?: unknown };
    if (typeof state.binary === 'string' && path.isAbsolute(state.binary) && fs.existsSync(state.binary)) {
      return `"${state.binary}"`;
    }
  } catch { /* Fall back to a PATH lookup. */ }
  return 'shadow-check';
}

export interface DaemonOptions {
  projectRoot: string;
  cacheBaseDir?: string;
}

// Only personal resources and tools belong to the global service.
const GLOBAL_METHODS = new Set<IpcMethod>([
  'health', 'shutdown', 'plugin_command', 'global_sources', 'feishu_table_command',
  feishuTaskMethods.list, feishuTaskMethods.show, feishuTaskMethods.report,
  'list_all_todos', 'list_todos', 'add_todo', 'add_todo_once', 'update_todo', 'update_todo_status', 'delete_todo',
]);

export class ShadowToolchainDaemon {
  public readonly workspace: ShadowWorkspace;
  public readonly telemetry: TelemetryTracker;
  private unlock?: () => Promise<void>;
  private readonly options: DaemonOptions;
  private readonly ipcServer: IpcServer;
  private pluginMarket?: PluginMarket;
  private readonly promptSources = new Map<string, string>();
  private startedAt = 0;
  private running = false;
  private readonly globalService: boolean;
  private readonly lanhuScheduler: ReturnType<typeof createLanhuScheduler>;

  private get market(): PluginMarket {
    return this.pluginMarket ??= new PluginMarket(this.workspace, undefined, ({ pluginId, toolName, caller, durationMs, status }) => {
      // Enriched IPC events below already include file paths, source aliases or snapshot labels.
      if (caller === 'desktop' || caller === 'daemon' || caller === 'runtime') return;
      if (status === 'success' && ['create_snapshot', 'pull_source', 'report_back_source'].includes(toolName)) return;
      if (status === 'success' && caller === 'ipc' && toolName === 'acquire_file_locks') return;
      const agent = ['cli', 'mcp', 'hook-cli', 'codex', 'antigravity', 'cursor', 'claude-code', 'deepseek', 'workbuddy']
        .find(id => id === caller) as AgentCaller | undefined;
      this.telemetry.record({
        pluginId, tool: toolName, caller: agent ?? 'unknown', durationMs,
        failed: status === 'failed', blocked: status === 'blocked',
      });
    });
  }

  constructor(options: DaemonOptions) {
    this.options = options;
    this.workspace = new ShadowWorkspace(options.projectRoot, options.cacheBaseDir);
    this.globalService = isGlobalServiceRoot(this.workspace.paths.projectRoot);
    this.lanhuScheduler = createLanhuScheduler(this.workspace, this.globalService, () => this.market);
    this.telemetry = new TelemetryTracker();
    const actions: Record<string, string> = { create_snapshot: '创建 Git 快照',
      manage_task_version: '管理任务包版本', acquire_file_locks: '申请文件锁',
      release_file_locks: '释放文件锁' };
    const ctx = projectContext(this.workspace.paths.projectRoot, options.cacheBaseDir);
    this.ipcServer = new IpcServer(this.workspace.paths.socketPath, (method, raw, run) => {
      if (!actions[method]) return run();
      const params = (raw || {}) as { taskId?: string; action?: string; version?: number; label?: string };
      const target = [params.taskId, params.action, params.version, params.label].filter(Boolean).join(' ');
      return traceOperation(ctx, actions[method], target, run);
    }, this.globalService ? GLOBAL_METHODS : undefined);
    this.registerIpcHandlers();
  }

  public async start(): Promise<DaemonHealthResult> {
    if (this.running) {
      return this.getHealth();
    }

    fs.mkdirSync(this.workspace.paths.rootDir, {recursive: true});
    this.unlock = await lockfile.lock(this.workspace.paths.rootDir);
    try {
      return await this.startOwned();
    } catch (err) {
      if (this.running) await this.stop();
      else await this.unlock();
      throw err;
    }
  }

  private async startOwned(): Promise<DaemonHealthResult> {
    this.startedAt = Date.now();
    this.workspace.ensureInitialized();

    await this.ipcServer.start();
    this.running = true;
    // A plan is opt-in per source. The desktop no longer has a current
    // workspace whose navigation events could resume a project scheduler.
    this.lanhuScheduler.setActive(true);
    this.workspace.writePid(process.pid);

    return this.getHealth();
  }

  public async stop(): Promise<void> {
    if (!this.running) return;
    this.running = false;
    this.lanhuScheduler.setActive(false);

    this.pluginMarket?.runtime.abortActive();
    await closeDocumentLogins(this.workspace);
    await this.ipcServer.stop();
    this.workspace.clearPid();
    await this.unlock?.();
    this.unlock = undefined;
  }

  public getHealth(): DaemonHealthResult {
    return {
      pid: process.pid,
      runtimePath: fileURLToPath(import.meta.url),
      todoScope: 'global',
      scope: this.globalService ? 'global' : 'project',
      ipcMethods: this.ipcServer.registeredMethods(),
      lanhuCatalogActions: this.globalService ? ['schedule'] : ['schedule', 'get', 'sync', 'select', 'pull', 'refresh', 'enqueue', 'enqueue-refresh', 'retry-failed', 'confirm-blank', 'cancel', 'page'],
      projectRoot: this.workspace.paths.projectRoot,
      projectHash: this.workspace.paths.projectHash,
      shadowDir: this.workspace.paths.rootDir,
      socketPath: this.workspace.paths.socketPath,
      uptimeMs: this.startedAt > 0 ? Date.now() - this.startedAt : 0,
    };
  }

  private lockWorkspace(cachePath: string) {
    const legacy = path.join(this.workspace.paths.rootDir, 'locks.json');
    const destination = path.join(cachePath, 'locks.json');
    const info = fs.lstatSync(legacy, { throwIfNoEntry: false });
    if (info) {
      if (!info.isFile() || info.nlink !== 1 || fs.existsSync(destination)) {
        throw new PluginError('PLUGIN_STORAGE_UNSAFE', 'Cannot migrate Git file leases safely.');
      }
      fs.renameSync(legacy, destination);
    }
    return { paths: { rootDir: cachePath, projectRoot: this.workspace.paths.projectRoot } };
  }

  private registerIpcHandlers(): void {
    this.ipcServer.register('health', () => this.getHealth());
    if (this.globalService) {
      this.ipcServer.register('global_sources', params => handleGlobalSources(this.workspace, params, this.market, this.lanhuScheduler));
      this.ipcServer.register('list_all_todos', () => listAllTodos(this.workspace));
    }
    this.ipcServer.register('plugin_command', async (raw) => {
      try {
        const { command } = (raw ?? {}) as { command?: string };
        if (command === 'desktop_data') return this.market.desktopData((raw as { id?: string }).id, (raw as { input: unknown }).input);
        return await this.market.command(raw);
      } catch (error) {
        return pluginFailure(error);
      }
    });
    this.ipcServer.register('feishu_table_command', (raw) => this.market.feishuTable(raw));

    for (const [operation, method] of Object.entries(feishuTaskMethods)) {
      this.ipcServer.register(method, async raw => {
        const { runFeishuTask, FeishuTaskApi, feishuTaskFailure } = await import('../tools/feishu-tasks.js');
        const caller = (raw as { caller?: AgentCaller } | undefined)?.caller;
        let result: FeishuTaskResult | undefined;
        try {
          return await this.market.runtime.execute(FEISHU_PLUGIN_ID, method, caller ?? 'cli', async ctx => {
            const api = new FeishuTaskApi(await openWorkspaceFeishuTaskRequest(ctx));
            result = await runFeishuTask(operation as FeishuTaskOperation, raw, {
              projectRoot: this.workspace.paths.projectRoot, caller, openApi: async () => api, signal: ctx.signal,
              createSnapshot: (project, label) => this.market.runGitSafety('create_snapshot', caller ?? 'cli',
                (git, ctx) => git.createGitSafetySnapshot(project, label, ctx.signal)),
            });
            if (!result.ok && !['FEISHU_TASK_INVALID_INPUT',
              'FEISHU_TASK_COMPLETION_DISABLED'].includes(result.error.code)) {
              throw new PluginError('PLUGIN_CALL_FAILED', 'Feishu task operation failed.');
            }
            return result;
          });
        } catch (error) {
          if (result && error instanceof PluginError && error.code === 'PLUGIN_CALL_FAILED') return result;
          return feishuTaskFailure(error, error instanceof PluginError ? error.code : undefined);
        }
      });
    }

    this.ipcServer.register('graphify_gate', async (rawParams) => {
      const t0 = Date.now();
      const params = (rawParams ?? {}) as { caller?: AgentCaller };
      if (!this.market.runtime.has('graphify') ||
          (this.market.runtime.has('codegraph') && this.market.runtime.enabled('codegraph'))) {
        return { enabled: false, compactText: '' };
      }
      const { status } = this.market.runtime.state('graphify', 0);
      if (status === 'disabled' || status === 'circuit_open') {
        return { enabled: false, compactText: '' };
      }
      const cli = cliCommand();
      const graphify = this.market.runtime.list(new Set()).find(item => item.manifest.id === 'graphify');
      const summary = graphify
        ? gateDirective(graphify.manifest, cli)
        : `Graphify 知识图谱门禁已开启；跨模块探索或改动前优先调用 MCP 工具 \`get_repo_map\` / \`read_code_skeleton\` / \`get_file_impact\`，或运行 \`${cli} plugin run graphify query <keyword>\` / \`god-nodes\`。`;
      const note = 'gate-ready';
      const compactText = `- [Graphify Gate] ${summary}`;
      if (params.caller !== 'desktop') {
        this.telemetry.record({
          caller: params.caller ?? 'hook-cli',
          tool: 'graphify_gate',
          durationMs: Date.now() - t0,
          note,
        });
      }
      return { enabled: true, note, compactText };
    });

    this.ipcServer.register('plugin_gate', async (rawParams) => {
      const t0 = Date.now();
      const params = (rawParams ?? {}) as {
        caller?: AgentCaller;
        phase?: 'session_start' | 'user_prompt';
        prompt?: string;
      };
      const phase = params.phase ?? 'session_start';
      const callerKey = String(params.caller ?? 'hook-cli').trim().toLowerCase();
      const allPlugins = this.market.runtime.list(new Set());
      // Legacy workspaces may have enabled both engines before they were exclusive.
      const enabledIds = new Set(allPlugins.filter(item => item.enabled).map(item => item.manifest.id));
      const active = allPlugins.filter((item) => {
        if (!item.enabled || item.manifest.conflictsWith?.some(id => enabledIds.has(id))) return false;
        const { status } = this.market.runtime.state(item.manifest.id, 0);
        return status !== 'disabled' && status !== 'circuit_open';
      });
      if (active.length === 0) {
        return { enabled: false, activePlugins: [], compactText: '' };
      }

      // Injected text comes only from manifest.injection; the gate never starts plugin processes.
      const gate = buildPluginGate(phase, active, {
        callerKey,
        prompt: typeof params.prompt === 'string' ? params.prompt : undefined,
        cli: cliCommand(),
      });
      if (!gate.enabled) return gate;
      if (params.caller !== 'desktop' && gate.note !== undefined) {
        this.telemetry.record({
          caller: params.caller ?? 'hook-cli',
          tool: 'plugin_gate',
          gate: { phase, pluginIds: gate.activePlugins },
          durationMs: Date.now() - t0,
          note: gate.note,
        });
      }
      return gate;
    });

    this.ipcServer.register('get_project_context', (rawParams) => {
      const t0 = Date.now();
      const params = (rawParams ?? {}) as { caller?: AgentCaller };
      const ctx = inspectProjectContext(this.workspace.paths.projectRoot);
      ctx.compactText += '\n' + sourceCatalog(this.workspace);
      if (params.caller !== 'desktop') {
        this.telemetry.record({
          caller: params.caller ?? 'unknown',
          tool: 'get_project_context',
          durationMs: Date.now() - t0,
          note: ctx.frameworks.join(' + '),
        });
      }
      return ctx;
    });

    this.ipcServer.register('get_file_impact', (rawParams) => {
      const t0 = Date.now();
      const params = (rawParams ?? {}) as { file?: string; caller?: AgentCaller };
      if (!params.file) throw new Error('Missing required param: file');
      const res = analyzeFileImpact(this.workspace.paths.projectRoot, params.file);
      if (params.caller !== 'desktop') {
        this.telemetry.record({
          caller: params.caller ?? 'hook-cli',
          tool: 'get_file_impact',
          files: [res.targetFile],
          durationMs: Date.now() - t0,
          note: `${res.importers.length} importers`,
        });
      }
      return res;
    });

    this.ipcServer.register('check_ipc_bridge', (rawParams) => {
      const t0 = Date.now();
      const params = (rawParams ?? {}) as { caller?: AgentCaller };
      const res = checkIpcBridge(this.workspace.paths.projectRoot);
      if (params.caller !== 'desktop') {
        this.telemetry.record({
          caller: params.caller ?? 'hook-cli',
          tool: 'check_ipc_bridge',
          durationMs: Date.now() - t0,
          errorCount: res.missingInBackend.length,
          warningCount: res.unusedInFrontend.length,
          note: `${res.matchedCount} aligned`,
        });
      }
      return res;
    });

    this.ipcServer.register('create_snapshot', async (rawParams) => {
      const t0 = Date.now();
      const params = (rawParams ?? {}) as { label?: string; caller?: AgentCaller };
      const res = await this.market.runGitSafety('create_snapshot', params.caller ?? 'cli',
        (git, ctx) => git.createGitSafetySnapshot(this.workspace.paths.projectRoot, params.label, ctx.signal));
      if (params.caller !== 'desktop') {
        this.telemetry.record({
          caller: params.caller ?? 'hook-cli',
          tool: 'create_snapshot',
          pluginId: 'git-safety',
          durationMs: Date.now() - t0,
          note: `${res.label} (${res.sha})`,
        });
      }
      return res;
    });

    this.ipcServer.register('list_tasks', (rawParams) => {
      const t0 = Date.now();
      const params = (rawParams ?? {}) as { caller?: AgentCaller };
      const items = listTaskPackets(this.workspace);
      if (params.caller && params.caller !== 'desktop') {
        this.telemetry.record({
          caller: params.caller,
          tool: 'list_tasks',
          durationMs: Date.now() - t0,
          note: `${items.length} tasks`,
        });
      }
      return items;
    });

    this.ipcServer.register('get_task_packet', async (rawParams) => {
      const params = (rawParams ?? {}) as { taskId?: string; version?: number; caller?: AgentCaller };
      if (!params.taskId) throw new Error('Missing required param: taskId');
      if (params.caller !== 'desktop') return readLive({ query: params.taskId, taskLookup: true, caller: params.caller });
      const packet = getTaskPacket(this.workspace, params.taskId, params.version);
      if (!packet) throw new Error(`Task packet not found: ${params.taskId}`);
      return packet;
    });

    this.ipcServer.register('manage_task_version', (rawParams) => {
      const params = (rawParams ?? {}) as {
        taskId: string;
        action: 'pin' | 'unpin' | 'delete' | 'prune';
        version?: number;
        maxVersions?: number;
      };
      if (!params.taskId || !params.action) {
        throw new Error('Missing taskId or action');
      }
      return manageTaskVersion(this.workspace, params);
    });

    this.ipcServer.register('list_sources', (rawParams) => {
      const t0 = Date.now();
      const params = (rawParams ?? {}) as { caller?: AgentCaller };
      const sources = params.caller === 'desktop' ? listLocalSources(this.workspace) : listConfiguredSources(this.workspace);
      const compactText = formatSourcesCompact(sources);
      if (params.caller && params.caller !== 'desktop') {
        this.telemetry.record({
          caller: params.caller,
          tool: 'list_sources',
          durationMs: Date.now() - t0,
          note: `${sources.length} sources`,
        });
      }
      return { sources, compactText };
    });

    this.ipcServer.register('save_source', (rawParams) => {
      const source = rawParams as ConfiguredDataSource;
      return saveConfiguredSource(this.workspace, source);
    });

    this.ipcServer.register('delete_source', (rawParams) => {
      const params = (rawParams ?? {}) as { alias: string };
      return deleteConfiguredSource(this.workspace, params.alias);
    });

    this.ipcServer.register('document_login', async raw => {
      const { alias, action } = raw as { alias: string; action: LoginAction };
      return manageDocumentLogin(this.workspace, alias, action);
    });
    this.ipcServer.register('lanhu_catalog', async raw => {
      const params = raw as Parameters<typeof manageLanhuCatalog>[1] | { action: 'resume-schedules' } | { action: 'pause-schedules' };
      if (params.action === 'resume-schedules' || params.action === 'pause-schedules') {
        this.lanhuScheduler.setActive(this.running && params.action === 'resume-schedules');
        return { compactText: '已更新工作区调度状态。' };
      }
      return manageLanhuCatalog(this.workspace, params, this.market, this.lanhuScheduler);
    });

    const readLive = async (params: { query: string; question?: string; caller?: AgentCaller; feishuOnly?: boolean; taskLookup?: boolean; refresh?: boolean }) => {
      const start = Date.now();
      const result = await pullConfiguredSource(this.workspace, params.query, params.question, { feishuOnly: params.feishuOnly, taskLookup: params.taskLookup }, params.refresh === true, this.market);
      const { executedPluginId, ...response } = result;
      this.telemetry.record({
        caller: params.caller ?? 'unknown', tool: 'pull_source', durationMs: Date.now() - start,
        pluginId: executedPluginId, note: result.source.alias,
        sourceMode: executedPluginId ? 'plugin' : result.source.kind === 'lanhu' ? 'snapshot' : 'document',
      });
      return { ...response, sourcePlugin: result.source.pluginId };
    };
    this.ipcServer.register('read_live_source', raw => readLive(raw as Parameters<typeof readLive>[0]));
    this.ipcServer.register('read_lanhu_snapshot', raw => readLive(raw as Parameters<typeof readLive>[0]));
    this.ipcServer.register('source_prompt_context', async raw => {
      const { prompt, sessionId, caller } = raw as { prompt: string; sessionId?: string; caller?: AgentCaller };
      const key = sessionId && sessionId.length <= 200 ? JSON.stringify([caller, sessionId]) : undefined;
      const sources = listConfiguredSources(this.workspace);
      const previous = key ? this.promptSources.get(key) : undefined;
      if (key) this.promptSources.delete(key);
      const match = promptSource(sources, prompt, previous);
      if (!match) return { compactText: '' };
      if (key) {
        if (this.promptSources.size >= 256) this.promptSources.delete(this.promptSources.keys().next().value!);
        this.promptSources.set(key, match.alias);
      }
      return readLive({ query: match.alias, question: prompt, caller });
    });

    this.ipcServer.register('pull_source', async (rawParams) => {
      const params = (rawParams ?? {}) as { query?: string; question?: string; caller?: AgentCaller; refresh?: boolean };
      if (!params.query) throw new Error('Missing required param: query (source alias or keyword)');
      if (params.caller !== 'desktop') return readLive({ ...params, query: params.query });
      const res = await pullConfiguredSource(this.workspace, params.query, params.question, undefined, params.refresh === true, this.market);
      return res;
    });

    this.ipcServer.register('report_back_source', async (rawParams) => {
      const t0 = Date.now();
      const params = reportBackParams.parse(rawParams);
      const { caller } = rawParams as { caller?: AgentCaller };
      const res = await reportBackConfiguredSource(this.workspace, params, this.market.runtime);
      if (caller !== 'desktop') {
        this.telemetry.record({
          caller: caller ?? 'hook-cli',
          tool: 'report_back_source',
          pluginId: res.source.pluginId,
          durationMs: Date.now() - t0,
          note: `${res.source.alias} · ${params.records ? params.records.length + ' 条记录' : params.recordId + ' -> ' + (params.status ?? 'updated')}`,
        });
      }
      return res;
    });

    this.ipcServer.register('list_todos', (rawParams) => {
      const t0 = Date.now();
      const params = (rawParams ?? {}) as { status?: TodoStatus | 'all'; caller?: AgentCaller };
      const todos = listWorkspaceTodos(this.workspace, params.status ?? 'all');
      const compactText = formatTodosCompact(todos);
      if (params.caller && params.caller !== 'desktop') {
        this.telemetry.record({
          caller: params.caller,
          tool: 'list_todos',
          durationMs: Date.now() - t0,
          note: `${todos.filter((t) => t.status !== 'done').length} pending`,
        });
      }
      return { todos, compactText, todoProjectHash: resolveTodoWorkspace(this.workspace).paths.projectHash };
    });

    for (const method of ['add_todo', 'add_todo_once'] as const) {
      this.ipcServer.register(method, (rawParams) => {
        const params = (rawParams ?? {}) as Parameters<typeof addWorkspaceTodo>[1];
        if (!params.title?.trim()) throw new Error('Missing todo title');
        if (method === 'add_todo_once' && !params.creationKey) throw new Error('Missing todo submission key');
        return addWorkspaceTodo(this.workspace, params);
      });
    }

    this.ipcServer.register('update_todo', (rawParams) => {
      const t0 = Date.now();
      const params = (rawParams ?? {}) as {
        id?: string;
        title?: string;
        note?: string;
        contentHtml?: string;
        attachments?: TodoAttachmentInput[];
        keepAttachmentIds?: string[];
        expectedRevision?: number;
        priority?: TodoPriority;
        status?: TodoStatus;
        caller?: AgentCaller;
      };
      if (!params.id) throw new Error('Missing todo id');
      const updated = editWorkspaceTodo(this.workspace, {
        id: params.id,
        title: params.title,
        note: params.note,
        contentHtml: params.contentHtml,
        attachments: params.attachments,
        keepAttachmentIds: params.keepAttachmentIds,
        expectedRevision: params.expectedRevision,
        priority: params.priority,
        status: params.status,
      });
      if (params.caller && params.caller !== 'desktop') {
        this.telemetry.record({
          caller: params.caller,
          tool: 'update_todo',
          durationMs: Date.now() - t0,
          note: `${updated.id} (${updated.status})`,
        });
      }
      return updated;
    });

    this.ipcServer.register('update_todo_status', (rawParams) => {
      const t0 = Date.now();
      const params = (rawParams ?? {}) as { id?: string; status?: TodoStatus; caller?: AgentCaller };
      if (!params.id || !params.status) throw new Error('Missing id or status');
      const updated = updateWorkspaceTodoStatus(this.workspace, params.id, params.status);
      if (params.caller && params.caller !== 'desktop') {
        this.telemetry.record({
          caller: params.caller,
          tool: 'update_todo_status',
          durationMs: Date.now() - t0,
          note: `${updated.id} -> ${updated.status}`,
        });
      }
      return updated;
    });

    this.ipcServer.register('get_repo_map', (rawParams) => {
      const t0 = Date.now();
      const params = (rawParams ?? {}) as {
        focus?: string[];
        tokenBudget?: number;
        maxDepth?: number;
        caller?: AgentCaller;
      };
      const res = generateRepoMap(this.options.projectRoot, {
        focus: params.focus,
        tokenBudget: params.tokenBudget,
        maxDepth: params.maxDepth,
      });
      if (params.caller && params.caller !== 'desktop') {
        this.telemetry.record({
          caller: params.caller,
          tool: 'get_repo_map',
          durationMs: Date.now() - t0,
          note: `${res.shownFiles}/${res.totalFiles} files`,
        });
      }
      return res;
    });

    this.ipcServer.register('read_code_skeleton', (rawParams) => {
      const t0 = Date.now();
      const params = (rawParams ?? {}) as { file?: string; caller?: AgentCaller };
      if (!params.file) throw new Error('Missing file parameter');
      const res = readCodeSkeleton(this.options.projectRoot, params.file);
      if (params.caller && params.caller !== 'desktop') {
        this.telemetry.record({
          caller: params.caller,
          tool: 'read_code_skeleton',
          durationMs: Date.now() - t0,
          note: `-${res.reductionPercent}% lines`,
        });
      }
      return res;
    });

    this.ipcServer.register('list_file_locks', async raw => {
      const caller = (raw as { caller?: string } | undefined)?.caller || 'ipc';
      return this.market.runGitSafety('list_file_locks', caller, (git, ctx) => {
        const locks = git.listActiveFileLocks(this.lockWorkspace(ctx.cachePath));
        return { locks, compactText: git.formatLocksCompact(locks) };
      });
    });

    this.ipcServer.register('check_file_locks', async (rawParams) => {
      const params = (rawParams ?? {}) as { sessionId?: string; files?: string[]; caller?: AgentCaller };
      const res = await this.market.runGitSafety('check_file_locks', params.caller ?? 'unknown', (git, ctx) =>
        git.checkFileLockConflicts(this.lockWorkspace(ctx.cachePath), {
          sessionId: params.sessionId || 'unknown',
          files: params.files ?? [],
        }));
      if (!res.ok) {
        const lines = res.conflicts.map(
          (c) =>
            `[QuiAI Loom File Lock] BLOCKED: ${c.file} is currently being edited by ${c.ownerCaller}:${c.ownerSessionId} (${Math.ceil(c.remainingSeconds / 60)}m left). Do NOT overwrite — ask the user or wait.`,
        );
        return { ...res, compactText: lines.join('\n') };
      }
      return { ...res, compactText: 'OK' };
    });

    this.ipcServer.register('acquire_file_locks', async (rawParams) => {
      const t0 = Date.now();
      const params = (rawParams ?? {}) as {
        sessionId?: string;
        caller?: AgentCaller;
        files?: string[];
        taskHint?: string;
        ttlMs?: number;
      };
      const sessionId = params.sessionId || params.caller || 'default-session';
      const res = await this.market.runGitSafety('acquire_file_locks', 'ipc', (git, ctx) =>
        git.acquireFileLocks(this.lockWorkspace(ctx.cachePath), {
          sessionId,
          caller: params.caller || 'unknown',
          files: params.files ?? [],
          taskHint: params.taskHint,
          ttlMs: params.ttlMs,
        }));
      if (!res.ok) {
        const lines = res.conflicts.map(
          (c) =>
            `[QuiAI Loom File Lock] BLOCKED: ${c.file} is currently being edited by ${c.ownerCaller}:${c.ownerSessionId} (${Math.ceil(c.remainingSeconds / 60)}m left). Do NOT overwrite — ask the user or wait.`,
        );
        this.telemetry.record({
          caller: params.caller ?? 'hook-cli',
          tool: 'file_lock_blocked',
          pluginId: 'git-safety',
          blocked: true,
          files: res.conflicts.map((c) => c.file),
          durationMs: Date.now() - t0,
          note: `blocked by ${res.conflicts[0]?.ownerSessionId ?? 'other'}`,
        });
        return { ...res, compactText: lines.join('\n') };
      }
      if (params.caller !== 'desktop') {
        this.telemetry.record({
          caller: params.caller ?? 'unknown', tool: 'acquire_file_locks', pluginId: 'git-safety',
          files: params.files, durationMs: Date.now() - t0,
        });
      }
      return { ...res, compactText: 'OK' };
    });

    this.ipcServer.register('release_file_locks', async (rawParams) => {
      const params = (rawParams ?? {}) as { file?: string; sessionId?: string; all?: boolean; caller?: AgentCaller };
      return this.market.runGitSafety('release_file_locks', params.caller ?? 'unknown', (git, ctx) => {
        const locks = git.releaseFileLocks(this.lockWorkspace(ctx.cachePath), params);
        return { locks, compactText: git.formatLocksCompact(locks) };
      });
    });

    this.ipcServer.register('scan_branch_overlaps', async raw => {
      const caller = (raw as { caller?: AgentCaller } | undefined)?.caller ?? 'unknown';
      return this.market.runGitSafety('scan_branch_overlaps', caller, (git, ctx) =>
        git.scanBranchFileOverlaps(this.workspace.paths.projectRoot, parsePorcelainV1Z, ctx.signal));
    });

    this.ipcServer.register('generate_release_notes', (rawParams) => {
      const t0 = Date.now();
      const params = (rawParams ?? {}) as { baseRef?: string; caller?: AgentCaller };
      const res = generateReleaseNotes(this.options.projectRoot, this.workspace, params.baseRef);
      if (params.caller && params.caller !== 'desktop') {
        this.telemetry.record({
          caller: params.caller,
          tool: 'generate_release_notes',
          durationMs: Date.now() - t0,
          note: `${res.changedFiles.length} files`,
        });
      }
      return res;
    });

    this.ipcServer.register('delete_todo', (rawParams) => {
      const params = (rawParams ?? {}) as { id?: string };
      if (!params.id) throw new Error('Missing id');
      return deleteWorkspaceTodo(this.workspace, params.id);
    });

    this.ipcServer.register('get_telemetry', async raw => {
      const params = raw as { activityOnly?: boolean; after?: number } | undefined;
      if (params?.activityOnly === true) return this.market.runtime.watchActivity(params.after);
      return {
        ...this.telemetry.getSnapshot(),
        activeCalls: this.pluginMarket?.runtime.activeCalls() ?? [],
      };
    });

    this.ipcServer.register('shutdown', async () => {
      setImmediate(() => {
        void this.stop();
      });
      return { stopping: true };
    });
  }
}
