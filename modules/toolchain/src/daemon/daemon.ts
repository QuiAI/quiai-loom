import lockfile from 'proper-lockfile';
import fs from 'node:fs';
import os from 'node:os';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type {
  AgentCaller,
  IpcMethod,
  DaemonHealthResult,
  GetDiagnosticsParams,
  GetDiagnosticsResult,
  TriggerLintParams,
  TriggerLintResult,
  TypecheckFreshness,
} from '@shadow/protocol';
import { inspectProjectContext } from '../context/project-context.js';
import { feishuTaskMethods, PluginError, type FeishuTaskOperation, type FeishuTaskResult } from '@shadow/protocol';
import { formatDiagnosticsCompact } from '../diagnostics/formatter.js';
import { DiagnosticsStore } from '../diagnostics/store.js';
import { IpcServer } from '../ipc/server.js';
import { FEISHU_PLUGIN_ID, openWorkspaceFeishuTaskRequest } from '../plugins/feishu-adapter.js';
import { PluginMarket, pluginFailure } from '../plugins/market.js';
import { FRONTEND_LINT_ID, isFrontendConfig, isFrontendDiagnosticPluginId, loadFrontendDiagnostics } from '../plugins/frontend-diagnostics-adapter.js';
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
  enableLint?: boolean;
  enableTypecheck?: boolean;
  enableWatcher?: boolean;
  oxlintBinary?: string;
  ts7Binary?: string;
  vueTscBinary?: string;
}

// Only personal resources and tools belong to the global service.
const GLOBAL_METHODS = new Set<IpcMethod>([
  'health', 'shutdown', 'plugin_command', 'global_sources', 'feishu_table_command',
  feishuTaskMethods.list, feishuTaskMethods.show, feishuTaskMethods.report,
  'list_all_todos', 'list_todos', 'add_todo', 'add_todo_once', 'update_todo', 'update_todo_status', 'delete_todo',
]);

const DIAGNOSTICS_LIFECYCLE_COMMANDS = new Set([
  'plugin_enable', 'plugin_disable', 'plugin_inherit', 'plugin_config_set', 'plugin_cache_clear', 'plugin_restart', 'plugin_recover',
]);

const IGNORED_DIRS = new Set([
  'node_modules',
  '.git',
  '.cache',
  '.turbo',
  '.nuxt',
  '.next',
  '.output',
  '.vite',
  '.venv',
  'venv',
  '__pycache__',
  'graphify-out',
]);

const OUTPUT_DIR_NAMES = new Set(['dist', 'dist-electron', 'out', 'build', 'target', 'coverage']);

// Only ask Git at ambiguous directory boundaries, never once per changed source file.
export function createWatchFilter(projectRoot: string): (relative: string) => boolean {
  const ignoredOutputs = new Map<string, boolean>();
  return relative => {
    const parts = relative.split(/[/\\]/);
    for (let i = 0; i < parts.length; i++) {
      const name = parts[i];
      if (IGNORED_DIRS.has(name) || /^\.(?:venv|screenshots|eb-tmp|electron-signing|idea|vscode|agents|claude|codex|mastergo|workbuddy)/i.test(name)) return true;
      if (!OUTPUT_DIR_NAMES.has(name)) continue;
      const dir = parts.slice(0, i + 1).join('/');
      let ignored = ignoredOutputs.get(dir);
      if (ignored === undefined) {
        const excluded = spawnSync('git', ['check-ignore', '-q', '--', dir + '/'], { cwd: projectRoot, stdio: 'ignore' });
        // Git can ignore a directory containing force-added source. A tracked descendant wins.
        const tracked = spawnSync('git', ['--literal-pathspecs', 'ls-files', '--error-unmatch', '--', dir], { cwd: projectRoot, stdio: 'ignore' });
        ignored = tracked.status !== 0 && (excluded.status !== 1 || !parts.slice(0, i).includes('src'));
        ignoredOutputs.set(dir, ignored);
      }
      if (ignored) return true;
    }
    return false;
  };
}

/**
 * Quiteer Loom 后台守护进程主控制器：
 * 编排影子工作区、双引擎监听、内存诊断池、AI 托管可观测遥测与 IPC 服务。
 */
export class ShadowToolchainDaemon {
  public readonly workspace: ShadowWorkspace;
  public readonly store: DiagnosticsStore;
  public readonly telemetry: TelemetryTracker;
  private unlock?: () => Promise<void>;
  private readonly options: DaemonOptions;
  private readonly ipcServer: IpcServer;
  private pluginMarket?: PluginMarket;
  private frontendDiagnostics?: InstanceType<Awaited<ReturnType<typeof loadFrontendDiagnostics>>['FrontendDiagnostics']>;
  private frontendError?: string;
  private frontendQueue = Promise.resolve();
  private readonly promptSources = new Map<string, string>();
  private watcherClose: (() => Promise<void>) | null = null;
  private configReloadTimer: NodeJS.Timeout | null = null;
  private startedAt = 0;
  private running = false;
  private readonly globalService: boolean;
  private readonly lanhuScheduler: ReturnType<typeof createLanhuScheduler>;

  private get market(): PluginMarket {
    return this.pluginMarket ??= new PluginMarket(this.workspace, undefined, {
      forceDefault: this.options.enableLint === true || this.options.enableTypecheck === true ||
        Boolean(this.options.oxlintBinary || this.options.ts7Binary || this.options.vueTscBinary),
      onEnable: () => this.restartFrontendDiagnostics(),
      doctor: () => this.frontendDiagnostics?.doctor() ?? [{
        key: 'runtime', label: 'Frontend diagnostics', status: this.frontendError && this.frontendError !== 'Frontend diagnostics circuit is open.' ? 'fail' : 'warn',
        detail: this.frontendError ?? 'Frontend diagnostics are disabled for this workspace.',
      }],
    }, ({ pluginId, toolName, caller, durationMs, status }) => {
      // Enriched IPC events below already include file paths, source aliases or snapshot labels.
      if (caller === 'desktop' || caller === 'daemon' || caller === 'runtime') return;
      if (pluginId === FRONTEND_LINT_ID && toolName === 'lint') return;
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
    this.store = new DiagnosticsStore(this.workspace.paths.projectRoot);
    this.telemetry = new TelemetryTracker();
    const actions: Record<string, string> = { create_snapshot: '创建 Git 快照',
      trigger_lint: '执行增量检查', manage_task_version: '管理任务包版本', acquire_file_locks: '申请文件锁',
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

    await this.startFrontendDiagnostics();
    try {
      await this.ipcServer.start();
    } catch (error) {
      this.frontendDiagnostics?.stop();
      throw error;
    }
    this.running = true;
    this.lanhuScheduler.setActive(this.globalService || process.env.QUITEER_DESKTOP_MANAGED !== '1');
    this.workspace.writePid(process.pid);

    await this.syncFrontendWatcher();

    return this.getHealth();
  }

  public async stop(): Promise<void> {
    if (!this.running) return;
    this.running = false;
    this.lanhuScheduler.setActive(false);

    if (this.configReloadTimer) {
      clearTimeout(this.configReloadTimer);
      this.configReloadTimer = null;
    }
    if (this.watcherClose) {
      await this.watcherClose();
      this.watcherClose = null;
    }

    this.pluginMarket?.runtime.abortActive();
    await closeDocumentLogins(this.workspace);
    await this.frontendQueue;
    this.frontendDiagnostics?.stop();
    this.frontendDiagnostics = undefined;
    await this.ipcServer.stop();
    this.workspace.clearPid();
    await this.unlock?.();
    this.unlock = undefined;
  }

  private async restartFrontendDiagnostics(): Promise<void> {
    this.frontendDiagnostics?.stop();
    this.frontendDiagnostics = undefined;
    if (this.running) await this.startFrontendDiagnostics();
    await this.syncFrontendWatcher();
  }

  private async startFrontendDiagnostics(): Promise<void> {
    this.frontendError = undefined;
    if (this.globalService || (this.options.enableLint === false && this.options.enableTypecheck === false)) return;
    try {
      const settings = this.market.frontendSettings();
      if (!settings) return;
      await this.market.runtime.execute(settings.ownerPluginId, 'start', 'daemon', async ctx => {
        const { FrontendDiagnostics, createDiagnosticsWorkspace } = await loadFrontendDiagnostics();
        ctx.signal.throwIfAborted();
        const workspace = createDiagnosticsWorkspace(this.workspace.paths.projectRoot, ctx.cachePath);
        const engine = new FrontendDiagnostics(workspace, this.store, {
          ...this.options,
          enableLint: this.options.enableLint !== false && settings.config.lintEnabled !== false,
          enableTypecheck: this.options.enableTypecheck !== false && settings.config.typecheckEnabled !== false,
        });
        this.frontendDiagnostics = engine;
        ctx.signal.addEventListener('abort', () => engine.stop(), { once: true });
        await engine.start();
      });
    } catch (error) {
      this.frontendDiagnostics?.stop();
      this.frontendDiagnostics = undefined;
      this.frontendError = error instanceof Error ? error.message : String(error);
    }
  }

  private async stopIneligibleFrontend(): Promise<void> {
    if (!this.frontendDiagnostics) return;
    if (!this.market.frontendSettings()) {
      this.frontendDiagnostics.stop();
      this.frontendDiagnostics = undefined;
      await this.syncFrontendWatcher();
    }
  }

  private async runFrontendLint(params: TriggerLintParams): Promise<TriggerLintResult> {
    const engine = this.frontendDiagnostics;
    let result: TriggerLintResult | undefined;
    let incomplete: PluginError | undefined;
    if (engine) {
      try {
        return await this.market.runtime.execute(FRONTEND_LINT_ID, 'lint', params.caller ?? 'cli', async ctx => {
          const abort = () => engine.stop();
          ctx.signal.addEventListener('abort', abort, { once: true });
          try {
            const { unavailable, ...report } = await engine.lintFiles(params.files);
            result = report;
            if (report.lintFailure) {
              const error = new PluginError('PLUGIN_CALL_FAILED', report.lintFailure);
              if (unavailable) incomplete = error;
              throw error;
            }
            return result;
          } finally {
            ctx.signal.removeEventListener('abort', abort);
          }
        }, { countFailure: error => error !== incomplete });
      } catch (error) {
        await this.stopIneligibleFrontend();
        return result ?? { scannedFiles: [], durationMs: 0, lintFailure: error instanceof Error ? error.message : String(error) };
      }
    }
    return { scannedFiles: [], durationMs: 0, lintFailure: this.diagnosticStates().lint.detail ?? 'Oxlint is unavailable' };
  }

  private queueFrontend<T>(operation: () => Promise<T>): Promise<T> {
    const task = this.frontendQueue.then(operation);
    this.frontendQueue = task.then(() => undefined, () => undefined);
    return task;
  }

  private diagnosticStates(): DaemonHealthResult['engines'] {
    const fallback = (name: string) => ({
      name, active: false, status: this.frontendError ? 'error' as const : 'disabled' as const,
      detail: this.frontendError ?? 'Frontend diagnostics plugin is disabled or unavailable',
    });
    return this.frontendDiagnostics?.states() ?? { lint: fallback('oxlint'), typecheck: fallback('ts7') };
  }

  public getHealth(): DaemonHealthResult {
    return {
      pid: process.pid,
      runtimePath: fileURLToPath(import.meta.url),
      scope: this.globalService ? 'global' : 'project',
      ipcMethods: this.ipcServer.registeredMethods(),
      lanhuCatalogActions: this.globalService ? ['schedule'] : ['schedule', 'get', 'sync', 'select', 'pull', 'refresh', 'enqueue', 'enqueue-refresh', 'retry-failed', 'confirm-blank', 'cancel', 'page'],
      projectRoot: this.workspace.paths.projectRoot,
      projectHash: this.workspace.paths.projectHash,
      shadowDir: this.workspace.paths.rootDir,
      socketPath: this.workspace.paths.socketPath,
      uptimeMs: this.startedAt > 0 ? Date.now() - this.startedAt : 0,
      engines: this.diagnosticStates(),
      summary: this.store.summarize(),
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
        const { id, command } = (raw ?? {}) as { id?: string; command?: string };
        if (command === 'desktop_data') return this.market.desktopData(id, (raw as { input: unknown }).input);
        if (!isFrontendDiagnosticPluginId(id) || !DIAGNOSTICS_LIFECYCLE_COMMANDS.has(command ?? '')) {
          const result = await this.market.command(raw);
          await this.stopIneligibleFrontend();
          return result;
        }
        return await this.queueFrontend(async () => {
          if (command === 'plugin_cache_clear') {
            this.frontendDiagnostics?.stop();
            this.frontendDiagnostics = undefined;
          }
          const result = await this.market.command(raw);
          // The enable hook already restarted the engines before inspecting them.
          const restarted = result.toggle?.workspaceUpdated && result.toggle.enabled;
          if (!restarted && (result.ok || result.toggle?.workspaceUpdated || command === 'plugin_cache_clear')) {
            await this.restartFrontendDiagnostics();
          }
          if (result.ok && this.frontendError) {
            const failure = pluginFailure(new PluginError('PLUGIN_RUNTIME_UNAVAILABLE', this.frontendError));
            return { ...failure, toggle: result.toggle };
          }
          return result;
        });
      } catch (error) {
        return pluginFailure(error);
      }
    });
    this.ipcServer.register('feishu_table_command', (raw) => this.market.feishuTable(raw));

    const getDiagnostics = async (rawParams: unknown) => {
      const t0 = Date.now();
      const params = (rawParams ?? {}) as GetDiagnosticsParams;
      const engines = this.diagnosticStates();
      const requestedTypecheck = !params.sources?.length || params.sources.some(source => source === 'ts7' || source === 'vue-tsc');
      const unavailableTypecheck = {
        status: 'checker_unavailable' as const,
        detail: engines.typecheck.detail ?? 'TypeScript checking is not enabled',
      };
      const checksLint = (!params.files?.length || params.files.some(file => /\.(?:[cm]?[jt]s|[jt]sx|vue)$/i.test(file)))
        && (!params.sources?.length || params.sources.includes('oxlint'));
      let remaining = params.freshTimeoutMs;
      if (params.fresh && checksLint && !params.files?.length && !params.lintFailure && this.options.enableLint !== false) {
        remaining = await this.frontendDiagnostics?.waitForInitialLint(remaining);
      }
      const checked: TypecheckFreshness | undefined = params.fresh
        ? await this.frontendDiagnostics?.getFreshness(params.files, remaining) ?? unavailableTypecheck
        : requestedTypecheck && this.options.enableTypecheck !== false &&
            (!this.frontendDiagnostics || ['disabled', 'error', 'running'].includes(engines.typecheck.status))
          ? await this.frontendDiagnostics?.getFreshness(params.files, 0) ?? unavailableTypecheck
          : undefined;
      let lintFailure = params.lintFailure;
      if (lintFailure == null && checksLint && this.options.enableLint !== false) {
        if (this.frontendDiagnostics && (params.fresh || ['disabled', 'error'].includes(engines.lint.status))) {
          lintFailure = this.frontendDiagnostics.getLintFailure(params.files);
        } else if (!this.frontendDiagnostics) {
          lintFailure = engines.lint.detail;
        }
      }
      const matched = this.store.query({
        files: params.files,
        severities: params.severities,
        sources: params.sources,
        maxItems: 0,
      });
      const allMatched = lintFailure ? matched.filter(d => d.source !== 'oxlint') : matched;
      const typecheckFreshness = checked && 'detail' in checked && !checked.diagnosticsCurrent
        ? {
            ...checked,
            lintErrorCount: allMatched.filter((d) =>
              d.severity === 'error' && d.source === 'oxlint',
            ).length,
          }
        : checked;
      const maxItems = params.maxItems ?? 100;
      const sliced = maxItems > 0 ? allMatched.slice(0, maxItems) : allMatched;
      const summary = this.store.summarize(allMatched);
      let compactText =
        params.includeCompactText === false
          ? ''
          : formatDiagnosticsCompact(sliced, {
              totalBeforeTruncation: allMatched.length,
            });

      const incompleteTypecheck = typecheckFreshness && 'detail' in typecheckFreshness;
      const code = lintFailure ? 'LINT_INCOMPLETE' : incompleteTypecheck ? 'TYPECHECK_INCOMPLETE' : undefined;
      if (incompleteTypecheck && params.includeCompactText !== false) {
        const message = `Typecheck incomplete (${typecheckFreshness.status}): ${typecheckFreshness.detail}`;
        compactText = compactText === 'OK: 0 diagnostics' ? message : `${compactText}\n${message}`;
      }

      if (lintFailure && params.includeCompactText !== false) {
        const message = `Lint incomplete: ${lintFailure}`;
        compactText = compactText === 'OK: 0 diagnostics' ? message : `${compactText}\n${message}`;
      }

      // 被动提醒机制：仅在当前 0 错误（Agent 空闲可收尾）且存在工作区待办时，附带 1 行极简提示
      if (params.includeCompactText !== false && params.caller !== 'desktop' && !lintFailure && summary.errorCount === 0 &&
          (!typecheckFreshness || !('detail' in typecheckFreshness))) {
        try {
          const pendingTodos = listWorkspaceTodos(this.workspace, 'pending');
          if (pendingTodos.length > 0) {
            compactText += `\n[Workspace Todos: ${pendingTodos.length} pending — run \`shadow-check todo\` and ask the user if they want to handle them next]`;
          }
        } catch (error) {
          compactText += `\n[Workspace Todos: ${String(error)}]`;
        }
      }

      // 非桌面端轮询时记入 AI 调用轨迹，确保驾驶舱真实反映 Agent 使用情况
      if (params.caller !== 'desktop') {
        // Presentation filters cannot establish that a previously seen error was fixed.
        const observed = params.sources || params.severities
          ? this.store.query({ files: params.files, maxItems: 0 })
          : allMatched;
        const counts = this.store.summarize(observed);
        this.telemetry.record({
          caller: params.caller ?? 'hook-cli',
          tool: 'get_diagnostics',
          files: params.files,
          diagnosticFiles: params.files?.map(file => this.store.normalizeFilePath(file)),
          durationMs: Date.now() - t0,
          diagnostics: lintFailure || (checked && 'detail' in checked && !checked.diagnosticsCurrent)
            ? undefined : observed,
          errorCount: counts.errorCount,
          warningCount: counts.warningCount,
          failed: Boolean(code),
        });
      }

      const result: GetDiagnosticsResult = {
        ...(code ? { incomplete: true, code } : {}),
        summary,
        diagnostics: sliced,
        compactText,
        ...(lintFailure ? { lintFailure } : {}),
        ...(typecheckFreshness ? { typecheckFreshness } : {}),
        engineStatus: this.diagnosticStates(),
      };
      return result;
    };
    this.ipcServer.register('get_diagnostics', getDiagnostics);

    const triggerLint = async (rawParams: unknown) => {
      const params = (rawParams ?? {}) as TriggerLintParams;
      const t0 = Date.now();
      let attempted = false;
      const res: TriggerLintResult = this.options.enableLint === false
        ? { scannedFiles: [], durationMs: 0 }
        : await this.queueFrontend(() => {
            attempted = Boolean(this.frontendDiagnostics);
            return this.runFrontendLint(params);
          });
      if (params.caller !== 'desktop') {
        if (params.sessionId && res.scannedFiles.length > 0 && this.market.gitSafetyEnabled()) {
          const sessionId = params.sessionId;
          const caller = params.caller ?? 'hook-cli';
          await this.market.runGitSafety('acquire_file_locks', caller, (git, ctx) =>
            git.acquireFileLocks(this.lockWorkspace(ctx.cachePath), { sessionId, caller, files: res.scannedFiles }));
        }
        this.telemetry.record({
          caller: params.caller ?? 'hook-cli',
          tool: 'trigger_lint',
          files: res.scannedFiles,
          pluginId: attempted ? FRONTEND_LINT_ID : undefined,
          durationMs: Date.now() - t0,
          blocked: !attempted,
          note: attempted ? undefined : '未启动代码检查',
          failed: Boolean(res.lintFailure),
        });
      }
      return res;
    };
    this.ipcServer.register('trigger_lint', triggerLint);

    for (const [operation, method] of Object.entries(feishuTaskMethods)) {
      this.ipcServer.register(method, async raw => {
        const { runFeishuTask, requireCleanFeishuCheck, FeishuTaskApi, feishuTaskFailure } = await import('../tools/feishu-tasks.js');
        const caller = (raw as { caller?: AgentCaller } | undefined)?.caller;
        if (this.globalService && (raw as { requireCleanCheck?: boolean })?.requireCleanCheck) {
          return feishuTaskFailure(new Error('代码验收需要指定工作区。'), 'FEISHU_TASK_INVALID_INPUT');
        }
        let result: FeishuTaskResult | undefined;
        try {
          return await this.market.runtime.execute(FEISHU_PLUGIN_ID, method, caller ?? 'cli', async ctx => {
            const api = new FeishuTaskApi(await openWorkspaceFeishuTaskRequest(ctx));
            result = await runFeishuTask(operation as FeishuTaskOperation, raw, {
              projectRoot: this.workspace.paths.projectRoot, caller, openApi: async () => api, signal: ctx.signal,
              createSnapshot: (project, label) => this.market.runGitSafety('create_snapshot', caller ?? 'cli',
                (git, ctx) => git.createGitSafetySnapshot(project, label, ctx.signal)),
              requireCleanCheck: () => requireCleanFeishuCheck(
                () => triggerLint({ caller }),
                lintFailure => getDiagnostics({ fresh: true, freshTimeoutMs: 12_000, lintFailure, caller, maxItems: 10 }),
              ),
            });
            if (!result.ok && !['FEISHU_TASK_INVALID_INPUT', 'FEISHU_TASK_DIAGNOSTICS_FAILED',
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
      let summary = `Graphify 图谱门禁已激活；跨模块探索或改动前优先调用 MCP 工具 \`get_repo_map\` / \`read_code_skeleton\` / \`get_file_impact\`，或运行 \`${cli} plugin run graphify query <keyword>\` / \`god-nodes\`。`;
      let note = 'gate-ready';
      try {
        const probe = Promise.race([
          this.market.command({ id: 'graphify', command: 'plugin_cli', args: ['status'] }, 'daemon'),
          new Promise<null>(resolve => setTimeout(() => resolve(null), 1000)),
        ]);
        const reply = await probe;
        if (reply && reply.ok && reply.result && typeof reply.result === 'object') {
          const r = reply.result as Record<string, unknown>;
          const nodes = r.nodeCount ?? r.nodes;
          const communities = r.communityCount ?? r.communities;
          if (typeof nodes === 'number') {
            note = `${nodes} nodes` + (typeof communities === 'number' ? ` · ${communities} clusters` : '');
            summary = `Graphify 图谱就绪（${note}）；跨模块探索优先调用 MCP 工具 \`get_repo_map\` / \`read_code_skeleton\` / \`get_file_impact\`，或运行 \`${cli} plugin run graphify query <keyword>\` / \`god-nodes\`。`;
          }
        }
      } catch {
        note = 'gate-unbuilt';
      }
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
      const hasSplitDiagnostics = active.some(
        (item) => item.manifest.id === 'frontend-lint' || item.manifest.id === 'frontend-typecheck',
      );
      const filtered = active.filter(
        (item) => !(hasSplitDiagnostics && item.manifest.id === 'frontend-diagnostics'),
      );
      if (filtered.length === 0) {
        return { enabled: false, activePlugins: [], compactText: '' };
      }

      const dataSourceKeywords: Record<string, RegExp> = {
        'lanhu-design': /蓝湖|lanhu|原型|设计稿|切图|接口文档|样式稿|ui稿|设计图/i,
        [FEISHU_PLUGIN_ID]: /飞书|feishu|多维表格|bitable|任务单|需求单|需求表|排期|缺陷表|飞书任务/i,
        dbhub: /数据库|dbhub|mysql|postgres|sqlite|mssql|sql|表结构|schema|字段|库表|查表/i,
        context7: /context7|官方文档|第三方库|sdk|api文档|api用法|怎么用|迁移指南|migration|版本升级/i,
        'sentry-observability': /sentry|报错|异常|堆栈|stacktrace|线上崩溃|告警|issue/i,
      };
      const isDataSource = (id: string) => Object.prototype.hasOwnProperty.call(dataSourceKeywords, id);

      const cli = cliCommand();
      const gateDirectives: Record<string, string> = {
        codegraph:
          `CodeGraph 用于符号调用与影响分析。先运行 \`${cli} plugin run codegraph status\`，需要时建图或同步，再用 callers / callees / impact 查询并核对源码。`,
        graphify:
          `Graphify 知识图谱门禁已开启；跨模块探索或改动前优先调用 MCP 工具 \`get_repo_map\` / \`read_code_skeleton\` / \`get_file_impact\`，或运行 \`${cli} plugin run graphify query <keyword>\` / \`god-nodes\`。`,
        'quiteer-pilot':
          `Quiteer Pilot 桌面验收门禁已开启；涉及 Electron / Windows GUI 界面验收时必须调用 \`qpilot\` / \`${cli} plugin run quiteer-pilot\`，禁止盲猜 UI 状态。`,
        'web-electron-verify':
          `Playwright 验收门禁已开启；Web / Electron 端到端与视觉回归验收必须运行 \`${cli} plugin run web-electron-verify\`。`,
        'frontend-lint':
          `Oxlint 代码检查门禁已开启；改动前端代码后必须经由 MCP \`trigger_lint\` / \`get_diagnostics\` 或 \`${cli} --fresh\` 校验零错误。`,
        'frontend-typecheck':
          `TypeScript / Vue 类型检查门禁已开启；改动代码后必须经由 MCP \`get_diagnostics\` 或 \`${cli} --fresh\` 确认零类型报错。`,
        'frontend-diagnostics':
          '前端诊断门禁已开启；改动代码后必须通过 MCP `get_diagnostics` / `trigger_lint` 校验零报错。',
        context7:
          `Context7 依赖文档门禁已命中；查询第三方库 API 必须优先走 \`${cli} plugin run context7\`，禁止凭旧记忆猜写法。`,
        'lanhu-design':
          `蓝湖设计稿门禁已命中；涉及页面样式、切图或接口文档时必须优先读取蓝湖数据源 (\`pull_source\` / \`${cli} sources pull lanhu\`)。`,
        [FEISHU_PLUGIN_ID]:
          '飞书多维表格与任务门禁已命中；涉及需求单、任务或表数据时必须先读取飞书数据源，禁止凭记忆编造字段。',
        dbhub:
          `DBHub 数据库门禁已命中；查表结构与只读 SQL 必须经由 \`${cli} plugin run dbhub\`，禁止手猜 Schema。`,
        'flutter-dart':
          `Flutter / Dart 诊断门禁已开启；改动 Dart 代码后必须经由 \`${cli} plugin run flutter-dart\` 校验。`,
        'sentry-observability':
          'Sentry 告警门禁已命中；排查线上报错前必须先拉取对应 Sentry Issue 堆栈上下文。',
        'git-safety':
          'Git 安全门禁已开启；高风险重构前必须通过 `create_snapshot` 创建安全快照并尊重文件互斥锁。',
        'ai-harness':
          'AI Harness 规则门禁已开启；跨端规则与 Hook 同步统一经由 Loom 管理。',
      };

      if (phase === 'user_prompt') {
        const promptText = String(params.prompt ?? '').trim();
        if (!promptText) {
          return { enabled: false, activePlugins: [], compactText: '' };
        }
        const matched = filtered.filter((item) => {
          const rx = dataSourceKeywords[item.manifest.id];
          return Boolean(rx && rx.test(promptText));
        });
        if (matched.length === 0) {
          return { enabled: false, activePlugins: [], compactText: '' };
        }
        const matchedIds = matched.map((item) => item.manifest.id);
        const lines = [
          `- [Loom 数据源门禁命中 · ${matchedIds.join(', ')}] 本轮提问命中已开启数据源，禁止凭旧记忆猜测：`,
          ...matched.map((item) => `  · [${item.manifest.id}] ${gateDirectives[item.manifest.id]}`),
        ];
        const compactText = lines.join('\n');
        const note = `keyword: ${matchedIds.join(', ')}`;
        if (params.caller !== 'desktop') {
          this.telemetry.record({
            caller: params.caller ?? 'hook-cli',
            tool: 'plugin_gate',
            gate: { phase: 'user_prompt', pluginIds: matchedIds },
            durationMs: Date.now() - t0,
            note,
          });
        }
        return { enabled: true, activePlugins: matchedIds, note, compactText };
      }

      // session_start phase: always inject engineering base gates; keep data-source plugins out of session_start
      // except a 1-line fallback for Antigravity/Gemini which lacks UserPromptSubmit hooks.
      const basePlugins = filtered.filter((item) => !isDataSource(item.manifest.id));
      const dataPlugins = filtered.filter((item) => isDataSource(item.manifest.id));
      const isNoPromptHookCaller = callerKey === 'antigravity' || callerKey === 'gemini';

      if (basePlugins.length === 0 && !(isNoPromptHookCaller && dataPlugins.length > 0)) {
        return { enabled: false, activePlugins: [], compactText: '' };
      }

      let graphifyMeta = '';
      if (basePlugins.some((item) => item.manifest.id === 'graphify')) {
        try {
          const probe = await Promise.race([
            this.market.command({ id: 'graphify', command: 'plugin_cli', args: ['status'] }, 'daemon'),
            new Promise<null>((resolve) => setTimeout(() => resolve(null), 900)),
          ]);
          const data = (probe && 'ok' in probe && probe.ok ? probe.result : null) as Record<string, unknown> | null;
          if (data && typeof data === 'object') {
            const stats = (data.stats ?? data) as Record<string, unknown>;
            const nodes = stats.nodes ?? stats.nodeCount ?? data.nodes;
            const communities = stats.communities ?? stats.communityCount ?? data.communities;
            if (typeof nodes === 'number') {
              graphifyMeta = `${nodes} nodes` + (typeof communities === 'number' ? ` · ${communities} clusters` : '');
            }
          }
        } catch {
          // Non-fatal
        }
      }
      if (graphifyMeta) {
        gateDirectives.graphify = `Graphify 知识图谱就绪 (${graphifyMeta})；跨模块架构探索必须先走 MCP \`get_repo_map\` / \`read_code_skeleton\` / \`get_file_impact\` 或 \`${cli} plugin run graphify query <keyword>\`。`;
      }

      const activeIds = basePlugins.map((item) => item.manifest.id);
      const lines = [
        `- [Loom 工程底座门禁 · 已开启 ${activeIds.length} 项] 以下插件为本次会话的强制工程与验收入口：`,
        ...basePlugins.map((item) => {
          const id = item.manifest.id;
          const rule =
            gateDirectives[id] ??
            `${item.manifest.name || id} 插件门禁已开启；相关任务必须优先调用 \`${cli} plugin run ${id}\` 获取准确结果。`;
          return `  · [${id}] ${rule}`;
        }),
      ];
      if (isNoPromptHookCaller && dataPlugins.length > 0) {
        lines.push(
          `  · [按需数据源] 已开启 ${dataPlugins.map((d) => d.manifest.id).join(' / ')}；仅当用户明确问及对应设计稿、飞书、库表、文档或报错时再调用对应工具。`,
        );
      }

      const compactText = lines.join('\n');
      const note = `session: ${activeIds.length} gates (${activeIds.join(', ')})`;
      if (params.caller !== 'desktop') {
        this.telemetry.record({
          caller: params.caller ?? 'hook-cli',
          tool: 'plugin_gate',
          gate: { phase: 'session_start', pluginIds: activeIds },
          durationMs: Date.now() - t0,
          note,
        });
      }
      return { enabled: true, activePlugins: activeIds, note, compactText };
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
            `[Quiteer Loom File Lock] BLOCKED: ${c.file} is currently being edited by ${c.ownerCaller}:${c.ownerSessionId} (${Math.ceil(c.remainingSeconds / 60)}m left). Do NOT overwrite — ask the user or wait.`,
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
            `[Quiteer Loom File Lock] BLOCKED: ${c.file} is currently being edited by ${c.ownerCaller}:${c.ownerSessionId} (${Math.ceil(c.remainingSeconds / 60)}m left). Do NOT overwrite — ask the user or wait.`,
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
      const snapshot = (errors: number, complete: boolean) => ({
        ...this.telemetry.getSnapshot(errors, complete),
        activeCalls: this.pluginMarket?.runtime.activeCalls() ?? [],
      });
      // Polling the dashboard must not walk every compiler dependency when
      // recorded errors already preclude acceptance. Explicit fresh reads still
      // check the full program, as does every candidate zero-error result.
      const errors = this.store.summarize().errorCount;
      if (errors > 0) return snapshot(errors, false);
      const frontend = this.frontendDiagnostics;
      const freshness = await frontend?.getFreshness(undefined, 0);
      const { typecheck, lint } = this.diagnosticStates();
      const complete = frontend != null && frontend === this.frontendDiagnostics &&
        freshness?.status === 'complete' && typecheck.hasVerifiedResult === true &&
        (typecheck.status === 'ready' || typecheck.status === 'fallback') &&
        (lint.status === 'disabled' || (lint.status === 'ready' && !frontend.getLintFailure()));
      return snapshot(this.store.summarize().errorCount, complete);
    });

    this.ipcServer.register('shutdown', async () => {
      setImmediate(() => {
        void this.stop();
      });
      return { stopping: true };
    });
  }

  /**
   * 统一文件与配置热监听：
   * - 业务代码变动（.ts/.js/.vue）-> 触发快通道增量 oxlint（TS 由常驻 --watch 自动感知）
   * - 宿主配置变动（eslint/tsconfig/package.json）-> 防抖热重载影子配置并同步重启对应引擎，上报驾驶舱
   */
  private handleFileEvent(filePath: string, removed = false): void {
    const baseName = path.basename(filePath);
    const isRootConfig = path.dirname(path.resolve(filePath)) === this.workspace.paths.projectRoot;

    if (/^tsconfig.*\.json$/i.test(baseName) && this.frontendDiagnostics) {
      void this.reloadShadowConfigs(baseName);
      return;
    }
    if (isRootConfig && isFrontendConfig(baseName) && this.frontendDiagnostics) {
      this.scheduleConfigReload(baseName);
      return;
    }

    this.frontendDiagnostics?.handleFileChange(filePath, removed);
  }

  private scheduleConfigReload(changedConfig: string): void {
    if (this.configReloadTimer) {
      clearTimeout(this.configReloadTimer);
    }
    this.configReloadTimer = setTimeout(() => {
      this.configReloadTimer = null;
      void this.reloadShadowConfigs(changedConfig);
    }, 250);
  }

  private async reloadShadowConfigs(changedConfig: string): Promise<void> {
    const t0 = Date.now();
    const actions = await this.queueFrontend(async () =>
      this.running ? await this.frontendDiagnostics?.reloadConfig(changedConfig) ?? [] : [],
    );

    if (changedConfig === 'package.json') {
      actions.push('project context refreshed');
    }

    this.telemetry.record({
      caller: 'desktop',
      tool: 'config_hot_reload',
      files: [changedConfig],
      durationMs: Date.now() - t0,
      note: actions.join(' · ') || 'config updated',
    });
  }

  private handleRemovedFile(file: string): void {
    this.frontendDiagnostics?.removeFile(file);
    this.store.removeFile(file);
    this.handleFileEvent(file, true);
  }

  private async syncFrontendWatcher(): Promise<void> {
    if (this.running && this.frontendDiagnostics && this.options.enableWatcher !== false) {
      if (!this.watcherClose) await this.startFileWatcher();
    } else if (this.watcherClose) {
      const close = this.watcherClose;
      this.watcherClose = null;
      await close();
    }
  }

  private async startFileWatcher(): Promise<void> {
    const projectRoot = this.workspace.paths.projectRoot;
    const isIgnoredWatchPath = createWatchFilter(projectRoot);
    try {
      const chokidar = await import('chokidar');
      const watcher = chokidar.watch(projectRoot, {
        ignoreInitial: true,
        followSymlinks: false,
        ignored: (targetPath: string) => isIgnoredWatchPath(path.relative(projectRoot, targetPath)),
      });
      watcher.on('add', (p: string) => this.handleFileEvent(p));
      watcher.on('change', (p: string) => this.handleFileEvent(p));
      watcher.on('unlink', (p: string) => this.handleRemovedFile(p));
      this.watcherClose = async () => {
        await watcher.close();
      };
      return;
    } catch {
      // fallback to native fs.watch
    }

    try {
      const nativeWatcher = fs.watch(projectRoot, { recursive: true }, (_event, filename) => {
        if (!filename || isIgnoredWatchPath(filename)) return;
        const full = path.join(projectRoot, filename);
        if (!fs.existsSync(full)) {
          this.handleRemovedFile(full);
        } else {
          this.handleFileEvent(full);
        }
      });
      this.watcherClose = async () => {
        nativeWatcher.close();
      };
    } catch {
      this.watcherClose = null;
    }
  }
}
