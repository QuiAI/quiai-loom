import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  globalPluginMode, isPluginId, parseLoomPluginManifest, PluginDoctorError, PluginError, PluginRuntimeManager,
} from '@quiai/loom-protocol';
import type { PluginCommandName, PluginCommandResult, PluginDoctorCheck, PluginDoctorResult, PluginInvocation, PluginRuntimeAdapter, PluginRuntimeContext } from '@quiai/loom-protocol';
import { migrateFeishuCache } from '../../runtime/task-archive-paths.mjs';
import type { ShadowWorkspace } from '../workspace/shadow-workspace.js';
import { doctorFeishu, FEISHU_MANIFEST, FEISHU_PLUGIN_ID, runFeishuCommand } from './feishu-adapter.js';
import { clientIdentity } from '../mcp/caller.js';
import { runPluginProcess } from './process.js';
import { AI_HARNESS_ID, AI_HARNESS_MANIFEST, loadAiHarness } from './ai-harness-adapter.js';
import {
  FRONTEND_DIAGNOSTICS_ID, FRONTEND_LINT_ID, FRONTEND_LINT_MANIFEST, FRONTEND_TYPECHECK_ID, FRONTEND_TYPECHECK_MANIFEST, hasFrontendConfig, isFrontendConfig, loadFrontendDiagnostics,
} from './frontend-diagnostics-adapter.js';
import { devopsManifest, doctorGitSafety, doctorPortRadar, GIT_SAFETY_ID, PORT_RADAR_ID, loadGitSafety } from './devops-adapter.js';
import { desktopData } from './desktop-data.js';
import { LocalPluginStorage } from './storage.js';
import { LANHU_MANIFEST, loadLanhuAdapter, loadPluginModule } from './adapters.js';
import { LANHU_PLUGIN_ID, LanhuDeferredError, lanhuCooldown, migrateSnapshots, resetLanhuQueues } from '../tools/lanhu-policy.js';
import { hasLanhuSession } from '../tools/document-session.js';
import { listConfiguredSources } from '../tools/sources-registry.js';

const SENTRY_ID = 'sentry-observability';
// Source plugins live at the repository root. Installed plugins are siblings of toolchain.
const toolchainParent = new URL('../../../', import.meta.url);
const sentryManifest = new URL(
  path.basename(fileURLToPath(toolchainParent)) === 'modules'
    ? '../plugins/sentry-observability/plugin.json' : 'plugins/sentry-observability/plugin.json',
  toolchainParent,
);
const loadSentry = () => loadPluginModule<{
  desktopIssues(ctx: PluginRuntimeContext, input: Record<string,string>): Promise<unknown>;
  SentryHttpError: new (status: number) => Error & { status: number };
  doctor(ctx: PluginRuntimeContext): Promise<PluginDoctorCheck[]>;
  execute(ctx: PluginRuntimeContext, action: string, input: Record<string,string>): Promise<{ issues?: {id:string; project:string; title:string}[]; packet?: object; markdown?: string }>;
}>(new URL('./runtime.mjs', sentryManifest));

const DBHUB_ID = 'dbhub';
const DBHUB_MANIFEST = new URL('../../../plugins/dbhub/plugin.json', import.meta.url);
const DBHUB_BRIDGE = new URL('./src/bridge.mjs', DBHUB_MANIFEST);
const DBHUB_CONFIG = new URL('./src/config.mjs', DBHUB_MANIFEST);
const DBHUB_RECOMMEND = new URL('./src/recommend.mjs', DBHUB_MANIFEST);
const databaseObjectTypes = new Set(['schema', 'table', 'view', 'column', 'procedure', 'function', 'index']);
// A connected SDK can also expose project mutations. Only advertise and forward
// workspace-independent reads when the daemon has no business project.
const globalMcpReads = new Set([
  'context7_resolve_library_id', 'context7_query_docs', 'flutter-dart_list_devices', 'flutter-dart_get_runtime_errors',
]);

export { FEISHU_PLUGIN_ID } from './feishu-adapter.js';
const CONTEXT7_MANIFEST = new URL('../../../plugins/context7/plugin.json', import.meta.url);
const feishuAdapter: PluginRuntimeAdapter = { doctor: doctorFeishu };

function readManifest(file: string): unknown {
  const stat = fs.lstatSync(file);
  if (!stat.isFile() || stat.size > 128 * 1024) {
    throw new PluginError('INVALID_PLUGIN_MANIFEST', 'Plugin manifest must be a regular JSON file up to 128 KiB.');
  }
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

function projectStacks(root: string, detectDbhubStacks?: typeof import('../../../plugins/dbhub/src/recommend.mjs')['detectDbhubStacks']): Set<string> {
  const stacks = new Set<string>();
  const pending = [{ dir: root, depth: 0 }];
  for (let entry = pending.pop(); entry; entry = pending.pop()) {
    const children = fs.readdirSync(entry.dir, { withFileTypes: true });
    const files = new Set(children.filter((child) => child.isFile()).map((child) => child.name));
    if ([...files].some(isFrontendConfig)) { stacks.add(FRONTEND_LINT_ID); stacks.add(FRONTEND_TYPECHECK_ID); }
    if (files.has('Cargo.toml')) stacks.add('rust');
    if (files.has('pubspec.yaml')) stacks.add('dart');
    if (files.has('pubspec.yaml') && /^\s+sdk:\s+flutter\s*$/m.test(fs.readFileSync(path.join(entry.dir, 'pubspec.yaml'), 'utf8'))) {
      stacks.add('flutter');
    }
    let dependencies: Record<string, unknown> | undefined;
    if (files.has('package.json')) {
      stacks.add('node');
      try {
        const pkg = JSON.parse(fs.readFileSync(path.join(entry.dir, 'package.json'), 'utf8'));
        const deps = { ...pkg.dependencies, ...pkg.devDependencies, ...pkg.peerDependencies };
        dependencies = deps;
        if (deps.vue || deps.nuxt) stacks.add('vue');
        if (deps.electron || deps['electron-vite']) stacks.add('electron');
        if (deps.react) stacks.add('react');
        if (deps.vite) stacks.add('vite');
        if (deps.playwright || deps['playwright-core'] || deps['@playwright/test'] || deps['@playwright/cli']) stacks.add('playwright');
        if (deps.pg || deps.postgres) stacks.add('postgres');
        if (deps['@tauri-apps/api']) stacks.add('tauri');
      } catch (error) {
        if (!(error instanceof SyntaxError)) throw error;
      }
    }
    detectDbhubStacks?.(stacks, entry.dir, files, dependencies);
    if (entry.depth >= 3) continue;
    for (const child of children) {
      if (!child.isDirectory() || child.name.startsWith('.') ||
        ['node_modules', 'target', 'dist', 'build', 'vendor', 'coverage'].includes(child.name)) continue;
      pending.push({ dir: path.join(entry.dir, child.name), depth: entry.depth + 1 });
    }
  }
  return stacks;
}

function badRequest(): never {
  throw new PluginError('INVALID_PLUGIN_REQUEST', 'Invalid plugin command or arguments.');
}

export function pluginFailure(error: unknown): Extract<PluginCommandResult<PluginCommandName>, { ok: false }> {
  if (error instanceof PluginError) {
    return { ok: false, ...error.failure(), ...(error instanceof PluginDoctorError && { doctor: error.doctor }) };
  }
  return { ok: false, code: 'PLUGIN_RUNTIME_UNAVAILABLE', message: 'Plugin runtime is unavailable.', incomplete: true };
}

function marketStorage(workspace: ShadowWorkspace, configRoot: string): LocalPluginStorage {
  return new LocalPluginStorage(
    workspace.paths.projectRoot,
    path.join(workspace.paths.rootDir, 'plugins'),
    path.join(configRoot, 'plugin-settings', workspace.paths.projectHash),
    new Map([[DBHUB_ID, path.join(configRoot, 'secrets', workspace.paths.projectHash)]]),

  );
}

export function openFeishuWorkspaceConfig(workspace: ShadowWorkspace) {
  const storage = marketStorage(workspace, path.join(os.homedir(), '.config', 'quiteer-loom'));
  return { config: storage.read(FEISHU_PLUGIN_ID, true).values, cachePath: storage.ensureCache(FEISHU_PLUGIN_ID) };
}

export class PluginMarket {
  readonly runtime: PluginRuntimeManager;
  private readonly storage: LocalPluginStorage;
  private readonly invalid = new Map<string, string>();
  private reject(id: string, error: unknown) {
    const reason = error instanceof Error ? error.message : 'Invalid manifest';
    this.invalid.set(id, reason);
    console.error('Rejected plugin %s: %s', id, reason);
  }
  private readonly cli = new Map<string, { entry: string; commands: string[] }>();
  private readonly servers = new Map<string, { command: string; args: string[] }>();
  private readonly descriptorsOnly = new Set<string>();

  constructor(private readonly workspace: ShadowWorkspace, private readonly configRoot = path.join(os.homedir(), '.config', 'quiteer-loom'),
    private readonly frontend?: { forceDefault?: boolean; doctor: () => PluginDoctorCheck[]; onEnable?: () => Promise<void> },
    onInvocation?: (event: PluginInvocation) => void) {
    this.storage = marketStorage(workspace, configRoot);
    this.runtime = new PluginRuntimeManager(this.storage, { onInvocation });

    try {
      migrateFeishuCache(workspace.paths.rootDir);
      const legacy = readManifest(fileURLToPath(FEISHU_MANIFEST)) as Record<string, unknown>;
      const { id, name, version, description } = legacy;
      const manifest = parseLoomPluginManifest({
        ...legacy.market as object, id, name, version, description,
      });
      if (manifest.id !== FEISHU_PLUGIN_ID) throw new Error('Built-in plugin ID mismatch.');
      this.runtime.register(manifest, feishuAdapter, true);
    } catch (error) {
      this.reject(FEISHU_PLUGIN_ID, error);
    }

    try {
      const manifest = parseLoomPluginManifest(readManifest(fileURLToPath(CONTEXT7_MANIFEST)));
      if (manifest.id !== 'context7') throw new Error('Built-in plugin ID mismatch.');
      const entry = fileURLToPath(new URL('./src/cli.mjs', CONTEXT7_MANIFEST));
      this.runtime.register(manifest, {
        doctor: async ctx => JSON.parse(await runPluginProcess(entry, ['doctor-checks'], ctx, {
          env: { CONTEXT7_API_KEY: String(ctx.config.CONTEXT7_API_KEY || process.env.CONTEXT7_API_KEY || '') },
        })),
      });
      if (manifest.mcpServer) this.servers.set(manifest.id, {
        command: process.execPath, args: [entry, ...manifest.mcpServer.args, '--project', workspace.paths.projectRoot],
      });
    } catch (error) {
      this.reject('context7', error);
    }

    try {
      const manifest = parseLoomPluginManifest(readManifest(fileURLToPath(DBHUB_MANIFEST)));
      if (manifest.id !== DBHUB_ID || !manifest.configSchema?.some(field => field.key === 'dsn' && field.secret)) {
        throw new Error('Invalid DBHub secret configuration.');
      }
      this.runtime.register(manifest, {
        doctor: async ctx => (await loadPluginModule<typeof import('../../../plugins/dbhub/src/bridge.mjs')>(DBHUB_BRIDGE)).doctor(ctx),
      });
    } catch (error) {
      this.reject(DBHUB_ID, error);
    }

    try {
      const manifest = parseLoomPluginManifest(readManifest(fileURLToPath(sentryManifest)));
      if (manifest.id !== SENTRY_ID || !manifest.configSchema?.some(field => field.key === 'authToken' && field.secret))
        throw new Error('Invalid Sentry manifest');
      this.runtime.register(manifest, { doctor: async ctx => {
        const checks = await (await loadSentry()).doctor(ctx);
        if (!this.storage.global && this.storage.globalSentryProjects().length) {
          return checks.map(check => check.missingRequired === 'configuration'
            ? { ...check, detail: '当前仓库未配置独立连接。桌面使用全局 Sentry，请用 --global 检查或查询全局连接。' }
            : check);
        }
        return checks;
      } });
    } catch (error) { this.reject(SENTRY_ID, error); }

    const flutterManifest = new URL('../../../plugins/flutter-dart/plugin.json', import.meta.url);
    try {
      const manifest = parseLoomPluginManifest(readManifest(fileURLToPath(flutterManifest)));
      if (manifest.id !== 'flutter-dart') throw new Error('Built-in plugin ID mismatch.');
      const entry = fileURLToPath(new URL('./src/cli.mjs', flutterManifest));
      this.runtime.register(manifest, {
        doctor: async ctx => JSON.parse(await runPluginProcess(entry, ['market-doctor'], ctx, {
          input: JSON.stringify({ projectRoot: workspace.paths.projectRoot, config: ctx.config }),
        })),
      });
      if (manifest.mcpServer) this.servers.set(manifest.id, manifest.mcpServer);
    } catch (error) {
      this.reject('flutter-dart', error);
    }

    try {
      const manifest = parseLoomPluginManifest(readManifest(fileURLToPath(LANHU_MANIFEST)));
      if (manifest.id !== LANHU_PLUGIN_ID) throw new Error('Built-in plugin ID mismatch.');
      this.runtime.register(manifest, {
        doctor: async ctx => (await loadLanhuAdapter()).doctor(ctx,
          listConfiguredSources(workspace).filter(source => source.kind === 'lanhu').map(source => source.url),
          address => hasLanhuSession(workspace, address), lanhuCooldown),
      }, true);
    } catch (error) {
      this.reject(LANHU_PLUGIN_ID, error);
    }

    for (const id of ['graphify', 'codegraph']) {
      try {
        const file = new URL(`../../../plugins/${id}/plugin.json`, import.meta.url);
        const manifest = parseLoomPluginManifest(readManifest(fileURLToPath(file)));
        if (manifest.id !== id) throw new Error('Built-in plugin ID mismatch.');
        this.runtime.register(manifest, {
          doctor: async ctx => JSON.parse(await runPluginProcess(fileURLToPath(new URL('./src/cli.mjs', file)),
            ['doctor', '--checks', '--project', workspace.paths.projectRoot], ctx)),
        });
      } catch (error) {
        this.reject(id, error);
      }
    }

    const verifyManifest = new URL('../../../plugins/web-electron-verify/plugin.json', import.meta.url);
    try {
      const manifest = parseLoomPluginManifest(readManifest(fileURLToPath(verifyManifest)));
      if (manifest.id !== 'web-electron-verify') throw new Error('Built-in plugin ID mismatch.');
      const entry = new URL('./src/doctor.mjs', verifyManifest);
      this.runtime.register(manifest, {
        doctor: async ctx => {
          const { doctor } = await loadPluginModule<{
            doctor(config: PluginRuntimeContext['config'], options: { cwd: string; projectRoot: string; signal: AbortSignal }): Promise<PluginDoctorCheck[]>;
          }>(entry);
          return doctor(ctx.config, { cwd: ctx.cachePath, projectRoot: workspace.paths.projectRoot, signal: ctx.signal });
        },
      });
    } catch (error) {
      this.reject('web-electron-verify', error);
    }

    const qpilotManifest = new URL('../../../plugins/quiteer-pilot/plugin.json', import.meta.url);
    try {
      const manifest = parseLoomPluginManifest(readManifest(fileURLToPath(qpilotManifest)));
      if (manifest.id !== 'quiteer-pilot') throw new Error('Built-in plugin ID mismatch.');
      const entry = new URL('./src/doctor.mjs', qpilotManifest);
      this.runtime.register(manifest, {
        doctor: async ctx => {
          const { doctor } = await loadPluginModule<{
            doctor(config: PluginRuntimeContext['config'], options: { cwd: string; projectRoot: string; signal: AbortSignal }): Promise<PluginDoctorCheck[]>;
          }>(entry);
          return doctor(ctx.config, { cwd: ctx.cachePath, projectRoot: workspace.paths.projectRoot, signal: ctx.signal });
        },
      });
    } catch (error) {
      this.reject('quiteer-pilot', error);
    }

    try {
      const manifest = parseLoomPluginManifest(readManifest(fileURLToPath(AI_HARNESS_MANIFEST)));
      if (manifest.id !== AI_HARNESS_ID) throw new Error('Built-in plugin ID mismatch.');
      this.runtime.register(manifest, {
        doctor: async () => (await loadAiHarness()).doctor(workspace.paths.projectRoot, this.storage.read(AI_HARNESS_ID, true).enabled),
      }, true);
    } catch (error) {
      this.reject(AI_HARNESS_ID, error);
    }

    const defaultFrontend = frontend?.forceDefault || hasFrontendConfig(workspace.paths.projectRoot);
    try {
      const manifest = parseLoomPluginManifest(readManifest(fileURLToPath(FRONTEND_LINT_MANIFEST)));
      if (manifest.id !== FRONTEND_LINT_ID) throw new Error('Built-in plugin ID mismatch.');
      this.runtime.register(manifest, {
        doctor: async () => {
          await loadFrontendDiagnostics();
          const all = frontend?.doctor() ?? [];
          const lintChecks = all.filter(c => /lint|oxlint/i.test(`${c.key} ${c.label}`));
          return lintChecks.length > 0
            ? lintChecks
            : [{ key: 'oxlint', label: 'Oxlint 代码检查', status: all.length ? 'pass' : 'warn', detail: all.length ? 'Oxlint 引擎已就绪。' : '当前未运行 Lint 会话。' }];
        },
      }, defaultFrontend);
    } catch (error) {
      this.reject(FRONTEND_LINT_ID, error);
    }

    try {
      const manifest = parseLoomPluginManifest(readManifest(fileURLToPath(FRONTEND_TYPECHECK_MANIFEST)));
      if (manifest.id !== FRONTEND_TYPECHECK_ID) throw new Error('Built-in plugin ID mismatch.');
      this.runtime.register(manifest, {
        doctor: async () => {
          await loadFrontendDiagnostics();
          const all = frontend?.doctor() ?? [];
          const tcChecks = all.filter(c => /type|ts|vue/i.test(`${c.key} ${c.label}`));
          return tcChecks.length > 0
            ? tcChecks
            : [{ key: 'typecheck', label: 'TypeScript / Vue 类型检查', status: all.length ? 'pass' : 'warn', detail: all.length ? '类型检查引擎已就绪。' : '当前未运行类型检查会话。' }];
        },
      }, defaultFrontend);
    } catch (error) {
      this.reject(FRONTEND_TYPECHECK_ID, error);
    }

    const devopsPlugins = [
      { id: GIT_SAFETY_ID, doctor: (ctx: PluginRuntimeContext) => doctorGitSafety(workspace.paths.projectRoot, ctx.signal) },
      { id: PORT_RADAR_ID, doctor: (ctx: PluginRuntimeContext) => doctorPortRadar(ctx.signal) },
    ];
    for (const { id, doctor } of devopsPlugins) {
      try {
        const manifest = parseLoomPluginManifest(readManifest(fileURLToPath(devopsManifest(id))));
        if (manifest.id !== id) throw new Error('Built-in plugin ID mismatch.');
        this.runtime.register(manifest, { doctor }, true);
      } catch (error) {
        this.reject(id, error);
      }
    }

    for (const { manifest } of this.runtime.list(new Set())) {
      if (['codegraph', 'graphify', 'context7', 'flutter-dart', 'web-electron-verify', 'quiteer-pilot'].includes(manifest.id)) {
        this.cli.set(manifest.id, {
          entry: fileURLToPath(new URL('../../../plugins/' + manifest.id + '/src/cli.mjs', import.meta.url)),
          commands: (manifest.capabilities ?? []).flatMap(cap => typeof cap !== 'string' && cap.kind === 'cli'
            ? [cap.name.slice(manifest.id.length + 1)] : []),
        });
      }
    }

    const catalog = path.join(configRoot, 'plugins');
    if (!fs.lstatSync(catalog, { throwIfNoEntry: false })?.isDirectory()) return;
    for (const folder of fs.readdirSync(catalog, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      const id = folder.name;
      if (!folder.isDirectory()) continue;
      if (!isPluginId(id)) { this.reject(id, new Error('Invalid plugin directory ID.')); continue; }
      const file = path.join(catalog, id, 'plugin.json');
      if (!fs.existsSync(file)) continue;
      if (this.runtime.has(id) || this.invalid.has(id)) {
        console.error('Rejected plugin %s: bundled ID already registered.', id);
        continue;
      }
      try {
        const raw = readManifest(file);
        // Legacy source manifests keep their existing discovery path.
        if (!raw || typeof raw !== 'object' || !Object.hasOwn(raw, 'manifestVersion')) continue;
        const manifest = parseLoomPluginManifest(raw);
        if (manifest.id !== id) throw new Error('Plugin ID and folder name differ.');
        // User-installed descriptors may contribute a Node stdio module. Never execute
        // a descriptor-supplied shell, runtime flag, or binary from PATH.
        if (manifest.mcpServer) {
          const { command, args } = manifest.mcpServer;
          const bundle = fs.realpathSync(path.dirname(file));
          const entry = args[0] && fs.realpathSync(path.resolve(bundle, args[0]));
          if (command !== 'node' || !entry || !entry.startsWith(bundle + path.sep) ||
            !/\.(?:mjs|cjs|js)$/.test(entry) || !fs.statSync(entry).isFile() ||
            !process.allowedNodeEnvironmentFlags.has('--permission')) {
            throw new Error('External MCP requires a bundled Node entry and filesystem permissions support.');
          }
          const cache = this.storage.cachePath(id);
          this.servers.set(id, { command: process.execPath, args: [
            '--permission', '--allow-fs-read=' + bundle, '--allow-fs-read=' + cache,
            '--allow-fs-write=' + cache, '--', entry, ...args.slice(1),
          ] });
        }
        this.runtime.register(manifest, {
          doctor: async () => [{
            key: 'adapter', label: 'Runtime adapter', status: manifest.skills?.length || manifest.mcpServer ? 'pass' : 'fail',
            detail: manifest.skills?.length || manifest.mcpServer ? 'Declarative harness contributions.' : 'Runtime adapter unavailable.',
          }],
        });
        if (!manifest.skills?.length && !manifest.mcpServer) this.descriptorsOnly.add(id);
      } catch (error) {
        this.servers.delete(id);
        this.reject(id, error);
      }
    }
  }

  private async setEnabled(id: string, setting: boolean | 'inherit', switchConflicts = false):
    Promise<PluginCommandResult<'plugin_enable' | 'plugin_disable' | 'plugin_inherit'>> {
    let result;
    try {
      result = this.runtime.enable(id, setting, switchConflicts);
    } catch (error) {
      let current: boolean | null = null;
      try { current = this.runtime.enabled(id); } catch { /* Unknown when settings are unreadable. */ }
      return { ...pluginFailure(error), toggle: { workspaceUpdated: false, enabled: current, harnessSync: 'not_started' } };
    }
    const enabled = result.enabled ?? null;
    const applied = { workspaceUpdated: true, enabled };
    // Enabling commits the switch. A missing prerequisite is a completed
    // inspection, not a reason to roll back the switch or skip Harness sync.
    let doctor: PluginDoctorResult | undefined;
    let syncError: ReturnType<typeof pluginFailure> | undefined;
    let harnessSync: 'completed' | 'not_required' | 'failed';
    try {
      harnessSync = await this.syncHarness();
    } catch (error) {
      harnessSync = 'failed';
      syncError = pluginFailure(error);
    }
    const toggle = { ...applied, harnessSync };
    if (enabled) {
      try {
        if (id === FRONTEND_LINT_ID || id === FRONTEND_TYPECHECK_ID) await this.frontend?.onEnable?.();
        doctor = await this.runtime.doctor(id);
      } catch (error) {
        if (error instanceof PluginDoctorError) doctor = error.doctor;
        else if (!syncError) {
          const failure = pluginFailure(error);
          return { ...failure, toggle, message: `插件已启用，依赖检查未完成。${failure.message}` };
        }
      }
    }
    if (syncError) {
      return { ...syncError, toggle, doctor,
        message: `工作区已${enabled ? '启用' : '停用'}插件 ${id}，Harness 同步失败：${syncError.message}` };
    }
    return { ok: true, result: doctor ? { ...result, doctor } : result, toggle };
  }

  private async syncHarness(): Promise<'completed' | 'not_required'> {
    if (this.storage.global) return 'not_required';
    if (this.runtime.has(AI_HARNESS_ID) && this.configRoot === path.join(os.homedir(), '.config', 'quiteer-loom') &&
        fs.existsSync(path.join(this.configRoot, 'harness', 'managed-files.json'))) {
      const output = await runPluginProcess(fileURLToPath(new URL('../../dist/cli/daemon-cli.js', import.meta.url)),
        ['harness', 'reconcile', '--project', this.workspace.paths.projectRoot], {
          config: {}, cachePath: this.storage.ensureCache(AI_HARNESS_ID),
          signal: AbortSignal.timeout(15_000),
        });
      const report = JSON.parse(output);
      if (report.errors.length) throw new PluginError('PLUGIN_CONFIG_INVALID', report.errors.join('\n'));
      return 'completed';
    }
    return 'not_required';
  }

  gitSafetyEnabled(): boolean {
    return this.runtime.has(GIT_SAFETY_ID) && this.storage.read(GIT_SAFETY_ID, true).enabled;
  }

  private async gitSafety() {
    if (!this.runtime.has(GIT_SAFETY_ID)) throw new PluginError('PLUGIN_RUNTIME_UNAVAILABLE', 'Git 安全插件未安装。');
    if (!this.gitSafetyEnabled()) throw new PluginError('PLUGIN_DISABLED', '此工作区已停用 Git 安全插件。');
    const adapter = await loadGitSafety();
    if (!this.gitSafetyEnabled()) throw new PluginError('PLUGIN_DISABLED', '此工作区已停用 Git 安全插件。');
    return adapter;
  }

  async runGitSafety<T>(
    action: string, caller: string,
    task: (adapter: Awaited<ReturnType<typeof loadGitSafety>>, ctx: PluginRuntimeContext) => T | Promise<T>,
  ): Promise<T> {
    if (!this.runtime.has(GIT_SAFETY_ID)) throw new PluginError('PLUGIN_RUNTIME_UNAVAILABLE', 'Git 安全插件未安装。');
    if (!this.gitSafetyEnabled()) throw new PluginError('PLUGIN_DISABLED', '此工作区已停用 Git 安全插件。');
    let refusal: PluginError | undefined;
    try {
      return await this.runtime.execute(GIT_SAFETY_ID, action, caller, async ctx => {
        const adapter = await this.gitSafety();
        ctx.signal.throwIfAborted();
        try {
          return await task(adapter, ctx);
        } catch (error) {
          if (action === 'create_snapshot' && error instanceof adapter.GitSnapshotRefusal) {
            refusal = new PluginError('PLUGIN_CALL_FAILED', error.code + ' · ' + error.message);
            throw refusal;
          }
          throw error;
        }
      }, {
        monitor: !(action === 'list_file_locks' && caller === 'desktop'),
        countFailure: error => error !== refusal,
      });
    } catch (error) {
      // Only fixed messages for recognized Git states may cross the runtime boundary.
      if (refusal && error instanceof PluginError && error.code === 'PLUGIN_CALL_FAILED') throw refusal;
      throw error;
    }
  }

  frontendSettings() {
    const isActive = (id: string) => {
      if (!this.runtime.has(id)) return false;
      const { status } = this.runtime.state(id, 0);
      return status !== 'disabled' && status !== 'circuit_open';
    };
    const lintEnabled = isActive(FRONTEND_LINT_ID);
    const typecheckEnabled = isActive(FRONTEND_TYPECHECK_ID);
    if (!lintEnabled && !typecheckEnabled) return;
    return {
      lintEnabled,
      typecheckEnabled,
      ownerPluginId: lintEnabled ? FRONTEND_LINT_ID : FRONTEND_TYPECHECK_ID,
      config: { lintEnabled, typecheckEnabled },
    };
  }

  prepareLanhuCache(): void {
    if (!this.runtime.has(LANHU_PLUGIN_ID) && fs.existsSync(LANHU_MANIFEST)) {
      throw new PluginError('PLUGIN_RUNTIME_UNAVAILABLE', '蓝湖插件适配器不可用。');
    }
    this.storage.ensureCache(LANHU_PLUGIN_ID);
    try {
      migrateSnapshots(this.workspace.paths.rootDir);
    } catch (error) {
      throw new PluginError('PLUGIN_STORAGE_ERROR', error instanceof Error ? error.message : '蓝湖缓存迁移失败。');
    }
  }

  async runLanhu<T>(action: string, caller: string, task: (ctx: PluginRuntimeContext) => Promise<T>, batchSize?: number): Promise<T> {
    // The standalone toolchain keeps its existing prototype reader when no plugin bundle is present.
    if (!this.runtime.has(LANHU_PLUGIN_ID) && !fs.existsSync(LANHU_MANIFEST)) {
      return task({
        cachePath: this.storage.ensureCache(LANHU_PLUGIN_ID),
        config: {},
        signal: AbortSignal.timeout(30_000),
      });
    }
    let original: unknown;
    try {
      return await this.runtime.execute(LANHU_PLUGIN_ID, action, caller, async ctx => {
        try { return await task(ctx); }
        catch (error) { original = error; throw error; }
      }, {
        batchSize,
        progressBudgetMs: action === 'catalog:sync' || action === 'pull_source' ? 120_000 : undefined,
        // Report interrupted transfers to their caller. They do not make the local reader unhealthy.
        countFailure: error => !(error instanceof LanhuDeferredError)
          && !(error instanceof PluginError && error.code === 'PLUGIN_TIMEOUT' && (action.startsWith('catalog:') || action === 'pull_source')),
      });
    } catch (error) {
      if (error instanceof PluginError && error.code === 'PLUGIN_CIRCUIT_OPEN') {
        throw new PluginError(error.code, '蓝湖同步已暂停。可查看本地资料，需要更新时请在此来源所属范围的插件详情中恢复同步。');
      }
      // Preserve the existing source CLI diagnostics. Runtime telemetry uses generic failures.
      if (error instanceof PluginError && error.code === 'PLUGIN_CALL_FAILED' && original instanceof Error) {
        throw new PluginError(error.code, original.message);
      }
      throw error;
    }
  }

  private async pilotAction(action: string, origin: 'cli' | 'daemon' | 'desktop'): Promise<PluginCommandResult<'plugin_cli'>> {
    let actionFailure: PluginError | undefined;
    try {
      const mod = await loadPluginModule<{
        runQpilotAction(
          config: PluginRuntimeContext['config'],
          action: string,
          options: { signal: AbortSignal },
        ): Promise<Record<string, unknown>>;
      }>(
        new URL('../../../plugins/quiteer-pilot/src/doctor.mjs', import.meta.url),
      );
      const result = await this.runtime.execute(
        'quiteer-pilot',
        action,
        origin,
        async ctx => {
          const output = await mod.runQpilotAction(ctx.config, action, { signal: ctx.signal });
          if (output.ok === false) {
            actionFailure = new PluginError(output.code === 'PLUGIN_TIMEOUT' ? 'PLUGIN_TIMEOUT'
              : output.code === 'BACKEND_MISSING' ? 'BACKEND_MISSING' : 'PLUGIN_CALL_FAILED',
              typeof output.message === 'string' ? output.message : 'quiteer-pilot 执行失败');
            throw actionFailure;
          }
          return output;
        },
        { countFailure: error => action !== 'events' && error !== actionFailure },
      );
      return { ok: true, result };
    } catch (error) {
      if (action === 'events') {
        return { ok: true, result: { available: false, rawCount: 0, sessions: [], runs: [], failures: [] } };
      }
      return pluginFailure(actionFailure ?? error);
    }
  }

  async desktopData(id: unknown, input: unknown) {
    if (id === 'codegraph' || id === 'graphify') {
      const args = (input as { args?: unknown } | null)?.args;
      if (id === 'graphify' && (!Array.isArray(args) || args.length !== 1 ||
        !['build', 'status', 'god-nodes'].includes(args[0]))) {
        return pluginFailure(new PluginError('INVALID_PLUGIN_REQUEST', '不支持的 Graphify 操作。'));
      }
      return this.command({ command: 'plugin_cli', id, args }, 'desktop');
    }
    if (id === 'quiteer-pilot') {
      const action =
        input && typeof input === 'object' && typeof (input as Record<string, unknown>).action === 'string'
          ? String((input as Record<string, unknown>).action)
          : 'events';
      if (!['upgrade', 'install-skill', 'events'].includes(action)) {
        return { ok: false, message: '不支持的 quiteer-pilot 操作。' };
      }
      return this.pilotAction(action, 'desktop');
    }
    // Preserve only the HTTP status across the runtime's error sanitization.
    let httpStatus: number | undefined;
    const sentry = async () => {
      const adapter = await loadSentry();
      return {
        async desktopIssues(ctx: PluginRuntimeContext, params: Record<string, string>) {
          try {
            return await adapter.desktopIssues(ctx, params);
          } catch (error) {
            if (error instanceof adapter.SentryHttpError) httpStatus = error.status;
            throw error;
          }
        },
      };
    };
    try {
      return { ok: true, result: await desktopData(this.runtime, this.storage, id, input, sentry,
        () => loadPluginModule<typeof import('../../../plugins/dbhub/src/bridge.mjs')>(DBHUB_BRIDGE)) };
    } catch (error) {
      if (id === SENTRY_ID) {
        if (httpStatus) {
          const code = httpStatus === 401 ? 'PLUGIN_AUTH_REQUIRED' : httpStatus === 403 ? 'PLUGIN_ACCESS_DENIED' : 'PLUGIN_CALL_FAILED';
          return { ok: false, incomplete: true, code, httpStatus, message: 'Sentry HTTP ' + httpStatus };
        }
        return pluginFailure(error);
      }
      if (id === 'dbhub' && error instanceof PluginError && error.code === 'PLUGIN_SQLITE_ACTIVE_WAL') {
        return { ok: false, ...error.failure() };
      }
      return { ok: false, message: '无法读取数据，请检查连接设置后重试。' };
    }
  }

  async command(raw: unknown, origin: 'cli' | 'daemon' | 'desktop' = 'cli'): Promise<PluginCommandResult<PluginCommandName>> {
    try {
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) badRequest();
      const { command, id, key, value, textValue, tail, objectType, pattern, caller } = raw as Record<string, unknown>;
      if (this.storage.global && command === 'plugin_list') {
        return { ok: true, result: this.runtime.list(new Set()) };
      }
      const recommend = command === 'plugin_list' && this.runtime.has(DBHUB_ID) && fs.existsSync(DBHUB_RECOMMEND)
        ? (await loadPluginModule<typeof import('../../../plugins/dbhub/src/recommend.mjs')>(DBHUB_RECOMMEND)).detectDbhubStacks
        : undefined;
      const stacksFor = (root: string) => projectStacks(root, recommend);
      if (command === 'plugin_list') {
        const list = this.runtime.list(stacksFor(this.workspace.paths.projectRoot));
        const graph = list.find(item => item.manifest.id === 'graphify');
        if (graph?.enabled) {
          const stacks: Set<string> | undefined = await import(new URL('../../../plugins/graphify/src/market.mjs', import.meta.url).href)
            .then(module => module.graphifyStacks(this.workspace.paths.projectRoot)).catch(() => undefined);
          graph.matchedStacks = graph.manifest.recommendedForStacks.filter(stack => graph.matchedStacks.includes(stack) || stacks?.has(stack));
          graph.recommended = graph.matchedStacks.length > 0;
        }
        return { ok: true, result: list };
      }
      if (command === 'plugin_status') {
        const legacy = path.join(this.workspace.paths.rootDir, 'lanhu-snapshots');
        const result = await this.runtime.statusAsync(pluginId => {
          if (pluginId === LANHU_PLUGIN_ID && fs.lstatSync(legacy, { throwIfNoEntry: false })) {
            this.prepareLanhuCache();
          }
        });
        return { ok: true, result };
      }
      if (!isPluginId(id)) badRequest();
      if (this.invalid.has(id)) throw new PluginError('INVALID_PLUGIN_MANIFEST', this.invalid.get(id)!);
      if (this.storage.global) {
        if (command === 'plugin_inherit') badRequest();
        if (globalPluginMode(id) === 'project') {
          throw new PluginError('PLUGIN_DISABLED', '此插件需要先选择工作区。');
        }
        if (id === 'context7' && command === 'plugin_cli') {
          throw new PluginError('INVALID_PLUGIN_REQUEST', '扫描项目依赖需要先选择工作区。');
        }
      }
      if (id === LANHU_PLUGIN_ID && (command === 'plugin_doctor' || command === 'plugin_cache_clear'
        || command === 'plugin_recover' || command === 'plugin_restart')) {
        this.prepareLanhuCache();
      }
      switch (command) {
        case 'plugin_cli': {
          const adapter = this.cli.get(id);
          const args = (raw as Record<string, unknown>).args;
          if (!adapter || !Array.isArray(args) || !args.every((arg): arg is string => typeof arg === 'string' &&
            !/^--project(?:=|$)/.test(arg))) badRequest();
          const commandName = adapter.commands.find(cmd => cmd.split(' ').every((part, index) => args[index] === part));
          if (!commandName) badRequest();
          if (id === 'quiteer-pilot' && ['upgrade', 'install-skill'].includes(commandName)) {
            if (args.length !== 1) badRequest();
            return this.pilotAction(commandName, origin);
          }
          if (id === 'codegraph') {
            const simple = ['build', 'sync', 'status'].includes(commandName);
            if (simple ? args.length !== 1 : args.length !== 2 || !args[1].trim() ||
                args[1].length > 256 || /^-|[\0\r\n]/.test(args[1])) badRequest();
          }
          const session = (raw as Record<string, unknown>).value;
          const fromStdin = id === 'flutter-dart' && ['session-status', 'runtime-errors'].includes(args[0]) && args.includes('--stdin');
          if (fromStdin && (typeof session !== 'string' || !session.trim() || session.length > 16384)) badRequest();
          const result = await this.runtime.execute(id, commandName, origin, ctx => runPluginProcess(adapter.entry,
            [...args, '--project', this.workspace.paths.projectRoot], ctx, {
              cliId: id,
              input: fromStdin && typeof session === 'string' ? session : undefined,
              env: { SHADOW_TOOLCHAIN_CACHE_DIR: path.dirname(this.workspace.paths.rootDir) },
            }), { countFailure: error => !(error instanceof PluginError &&
              (error.code.startsWith('CODEGRAPH_') ||
                ['CDP_UNAVAILABLE', 'CDP_AMBIGUOUS', 'FRESH_INSTANCE_REQUIRED', 'BACKEND_MISSING', 'SDK_NOT_FOUND'].includes(error.code))) });
          return { ok: true, result: JSON.parse(result) };
        }
        case 'plugin_mcp': {
          const server = this.servers.get(id);
          if (!server) badRequest();
          const request = (raw as { request?: { method?: string; params?: { name?: string } } }).request;
          if (this.storage.global && request?.method !== 'tools/list' && !globalMcpReads.has(request?.params?.name ?? '')) {
            throw new PluginError('INVALID_PLUGIN_REQUEST', '此 MCP 操作需要先选择工作区。');
          }
          const { invokePluginMcp } = await import('./mcp-bridge.js');
          const name = request?.params?.name;
          const tool = request?.method === 'tools/list' ? 'tools/list'
            : request?.method === 'tools/call' && typeof name === 'string' && name.startsWith(id + '_') &&
              /^[A-Za-z0-9_-]{1,128}$/.test(name) ? name : 'mcp';
          const result = await this.runtime.execute(id, tool, clientIdentity(caller) ?? 'mcp', async ctx => {
            if (id !== 'flutter-dart') return invokePluginMcp(id, server, request, ctx);
            const sdk = await loadPluginModule<{
              dartCommand(projectRoot: string, values: PluginRuntimeContext['config']): string;
            }>(new URL('../../../plugins/flutter-dart/src/plugin.mjs', import.meta.url));
            let command: string;
            try { command = sdk.dartCommand(this.workspace.paths.projectRoot, ctx.config); }
            catch (error) {
              if ((error as { code?: string })?.code === 'SDK_NOT_FOUND') {
                throw new PluginError('SDK_NOT_FOUND', 'Dart SDK unavailable.');
              }
              throw error;
            }
            return invokePluginMcp(id, { ...server, command }, request, ctx);
          }, { countFailure: error => !(error instanceof PluginError && error.code === 'SDK_NOT_FOUND') });
          if (this.storage.global && request?.method === 'tools/list' && Array.isArray(result.tools)) {
            return { ok: true, result: { ...result, tools: result.tools.filter(tool => globalMcpReads.has(tool.name)) } };
          }
          return { ok: true, result };
        }
        case 'plugin_sentry': {
          if (caller === 'mcp') badRequest();
          const { action, input = {} } = raw as Record<string, unknown>;
          if (id !== SENTRY_ID || typeof action !== 'string' ||
            !['sentry_list_issues','sentry_get_crash_packet','sentry_release_regressions','recent'].includes(action) ||
            !input || typeof input !== 'object' || Array.isArray(input) ||
            Object.values(input).some(v => typeof v !== 'string')) badRequest();
          const adapter = await loadSentry();
          try {
            const result = await this.runtime.execute(id, action, caller === 'desktop' ? caller : 'cli', async ctx => {
              try {
                return await adapter.execute(ctx, action, input as Record<string,string>);
              } catch (error) {
                if (error instanceof adapter.SentryHttpError) {
                  if (error.status === 401) throw new PluginError('PLUGIN_AUTH_REQUIRED', error.message);
                  if (error.status === 403) throw new PluginError('PLUGIN_ACCESS_DENIED', error.message);
                }
                throw error;
              }
            }, {
              countFailure: error => !(error instanceof PluginError &&
                (error.code === 'PLUGIN_AUTH_REQUIRED' || error.code === 'PLUGIN_ACCESS_DENIED')),
            });
            return { ok: true, result };
          } catch (error) {
            if (error instanceof PluginError && error.code === 'PLUGIN_ACCESS_DENIED') {
              throw new PluginError(error.code, 'Sentry HTTP 403 · 请核对 Token 的 event:read 权限和项目访问权限。');
            }
            throw error;
          }
        }
        case 'plugin_schema': {
          if (id !== DBHUB_ID || (objectType !== undefined && (typeof objectType !== 'string' || !databaseObjectTypes.has(objectType)))
            || (pattern !== undefined && (typeof pattern !== 'string' || pattern.length > 128))) badRequest();
          const { probeSchema } = await loadPluginModule<typeof import('../../../plugins/dbhub/src/bridge.mjs')>(DBHUB_BRIDGE);
          const source = caller === 'mcp' ? clientIdentity((raw as { agent?: unknown }).agent) ?? 'mcp' : 'cli';
          const result = await this.runtime.execute(id, 'dbhub_schema', source,
            ctx => probeSchema(ctx, { objectType, pattern }));
          return { ok: true, result };
        }
        case 'plugin_doctor': {
          const { disableMissing } = raw as Record<string, unknown>;
          if (disableMissing !== undefined && typeof disableMissing !== 'boolean') badRequest();
          try {
            return { ok: true, result: await this.runtime.doctor(id) };
          } catch (error) {
            if (!disableMissing || !(error instanceof PluginDoctorError)
              || !error.doctor.checks.some(check => check.missingRequired) || !this.runtime.enabled(id)) throw error;
            const change = await this.setEnabled(id, false);
            // A successful switch does not turn the failed check into a successful one.
            return change.ok
              ? { ...pluginFailure(error), toggle: change.toggle }
              : { ...change, doctor: error.doctor };
          }
        }
        case 'plugin_enable':
          if ('switchConflicts' in raw && typeof raw.switchConflicts !== 'boolean') badRequest();
          if (this.descriptorsOnly.has(id)) throw new PluginError('PLUGIN_RUNTIME_UNAVAILABLE', 'Plugin runtime adapter is unavailable.');
          return this.setEnabled(id, true, (raw as Record<string, unknown>).switchConflicts === true);
        case 'plugin_disable': return this.setEnabled(id, false);
        case 'plugin_inherit': return this.setEnabled(id, 'inherit');
        case 'plugin_config_get': {
          const result = this.runtime.configGet(id);
          if (id !== SENTRY_ID || this.storage.global) return { ok: true, result };
          const boundProject = String(this.storage.read(id, false).values.boundProject ?? '');
          return { ok: true, result: { id, values: { ...result.values, boundProject } } };
        }
        case 'plugin_config_set': {
          if (typeof key !== 'string') badRequest();
          if (id === SENTRY_ID && key === 'boundProject') {
            if (this.storage.global || typeof value !== 'string' ||
                (value !== '' && !this.storage.globalSentryProjects().includes(value))) {
              throw new PluginError('PLUGIN_CONFIG_INVALID', '请选择全局 Sentry 配置中的项目。');
            }
            const current = this.storage.read(id, false);
            this.storage.write(id, { ...current, values: { ...current.values, boundProject: value } });
            return { ok: true, result: { id, values: { boundProject: value } } };
          }
          if (id === DBHUB_ID) {
            const { parseDsn, validDbType, validTimeout } =
              await loadPluginModule<typeof import('../../../plugins/dbhub/src/config.mjs')>(DBHUB_CONFIG);
            if ((key === 'dsn' && !parseDsn(value)) ||
              (key === 'dbType' && !validDbType(value)) ||
              (key === 'queryTimeoutMs' && !validTimeout(textValue === true && typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : value))) {
              throw new PluginError('PLUGIN_CONFIG_INVALID', 'Invalid DBHub configuration value.');
            }
          }
          return { ok: true, result: this.runtime.configSet(id, key, value, textValue === true) };
        }
        case 'plugin_cache_clear': {
          const result = this.runtime.clearCache(id);
          if (id === LANHU_PLUGIN_ID) resetLanhuQueues(this.workspace.paths.rootDir);
          return { ok: true, result };
        }
        case 'plugin_logs':
          if (tail !== undefined && typeof tail !== 'number') badRequest();
          return { ok: true, result: this.runtime.logs(id, tail) };
        case 'plugin_restart': return { ok: true, result: await this.runtime.restart(id) };
        case 'plugin_recover': return { ok: true, result: await this.runtime.recover(id) };
        default: badRequest();
      }
    } catch (error) {
      const command = (raw as { command?: unknown } | null)?.command;
      if (error instanceof PluginError && error.code === 'PLUGIN_CONFIG_INVALID' &&
          (command === 'plugin_schema' || command === 'plugin_sentry')) {
        const message = command === 'plugin_schema'
          ? '当前范围缺少有效的只读数据库连接，请在 DBHub 配置 DSN。'
          : '请检查当前范围的 Sentry 连接。使用桌面全局连接时，请指定 --global。';
        return pluginFailure(new PluginError(error.code, message));
      }
      return pluginFailure(error);
    }
  }

  async feishuTable(raw: unknown): Promise<{ ok: true; result: string } | ReturnType<typeof pluginFailure>> {
    try {
      if (!raw || typeof raw !== 'object') badRequest();
      const { action, args, stdin, caller } = raw as Record<string, unknown>;
      if (typeof action !== 'string' || !['list', 'create', 'update', 'delete', 'pull', 'report-back'].includes(action) ||
        !Array.isArray(args) || !args.every((arg): arg is string => typeof arg === 'string') ||
        args.includes('--project') || (stdin !== undefined && typeof stdin !== 'string')) badRequest();
      const origin = caller === 'desktop' ? 'desktop' : 'cli';
      const result = await this.runtime.execute(FEISHU_PLUGIN_ID, 'feishu_' + action, origin, ctx =>
        runFeishuCommand([action, ...args], ctx, {
          input: stdin, caller: origin, projectRoot: this.workspace.paths.projectRoot, cacheBaseDir: path.dirname(this.workspace.paths.rootDir),
        }), { progressBudgetMs: 300_000 });
      return { ok: true, result };
    } catch (error) {
      const failure = pluginFailure(error);
      if (failure.code === 'PLUGIN_TIMEOUT') failure.message = '飞书操作超时，请核对原表后重试。';
      return failure;
    }
  }
}
