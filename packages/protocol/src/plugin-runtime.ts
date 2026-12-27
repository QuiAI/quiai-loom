import type {
  LoomPluginManifest, PluginConfigResult, PluginConfigValue, PluginDoctorResult, PluginErrorCode, PluginFailure,
  ActivePluginCall, PluginInvocation, PluginListItem, PluginLogEntry, PluginRuntimeState, PluginStatusResult,
} from './plugin-market.js';
import {
  isPluginConfigValue, parseLoomPluginManifest, parsePluginDoctorChecks, PLUGIN_SECRET_MASK, PluginError,
} from './plugin-validation.js';

export interface PluginRuntimeContext {
  cachePath: string;
  config: Readonly<Record<string, PluginConfigValue>>;
  signal: AbortSignal;
  /** Only supplied for a multi-step operation. Report a completed step, never a keepalive. */
  reportProgress?: () => void;
}

export interface PluginRuntimeAdapter {
  doctor(ctx: PluginRuntimeContext): Promise<unknown>;
  restart?(ctx: PluginRuntimeContext): Promise<void>;
}

export interface PluginSettings {
  enabled: boolean;
  values: Readonly<Record<string, PluginConfigValue>>;
  failures?: number;
  statusFailure?: boolean;
}

export interface PluginStorage {
  readonly global?: boolean;
  read(id: string, enabledByDefault: boolean): PluginSettings;
  write(id: string, settings: PluginSettings): void;
  writeFailures?(id: string, settings: PluginSettings): void;
  cachePath(id: string): string;
  ensureCache(id: string): string;
  ensureCacheAsync?(id: string): Promise<string>;
  measureCacheAsync?(id: string): Promise<number>;
  measureCache(id: string): number;
  clearCache(id: string): void;
}

interface Runtime {
  manifest: LoomPluginManifest;
  adapter: PluginRuntimeAdapter;
  enabledByDefault: boolean;
  active?: AbortController;
  open: boolean;
  failures: number;
  lastError: PluginFailure | null;
  doctor: PluginListItem['doctor'];
  latencies: number[];
  logs: PluginLogEntry[];
}

export const SQLITE_WAL_MESSAGE = '检测到 SQLite WAL 文件，无法直接预览。请先导出一致快照并连接快照文件，或在原数据库执行 checkpoint 合并 WAL，关闭连接后再试。';

const messages: Partial<Record<PluginErrorCode, string>> = {
  CODEGRAPH_MISSING: '未找到兼容的 CodeGraph CLI 1.6.7，请检查插件安装。',
  CODEGRAPH_WORKSPACE: '无法安全读取 Git 工作区，请检查 Git 和文件路径。',
  CODEGRAPH_STALE: '尚未建图或源码已变化，请先建图或增量更新。',
  CODEGRAPH_INCOMPLETE: '索引或结果不完整，请检查解析错误、文件大小或查询范围。',
  CODEGRAPH_SYMBOL: '符号不存在或存在多个定义，请先搜索符号确认。',
  PLUGIN_TIMEOUT: 'Plugin invocation timed out.',
  PLUGIN_STORAGE_UNSAFE: 'Unsafe plugin cache path.',
  PLUGIN_STORAGE_ERROR: 'Plugin storage error.',
  PLUGIN_PROCESS_EXIT: 'Plugin process exited unexpectedly.',
  CDP_UNAVAILABLE: '未连接到浏览器或 Electron 调试实例。请检查调试端口或指定 --cdp-endpoint。',
  CDP_AMBIGUOUS: '检测到多个调试实例，请用 --url 或 --cdp-endpoint 指定目标。',
  FRESH_INSTANCE_REQUIRED: '当前配置要求使用新实例，请先启动受控调试实例，再用 --fresh-instance 确认。',
  BACKEND_MISSING: '未找到可用的验证工具，请在插件市场下载运行资源。',
  SDK_NOT_FOUND: '未找到 Flutter 或 Dart SDK，请检查 PATH 和 flutterBin 设置。',
  PLUGIN_CALL_FAILED: 'Plugin invocation failed.',
  PLUGIN_SQLITE_ACTIVE_WAL: SQLITE_WAL_MESSAGE,
  PLUGIN_AUTH_REQUIRED: 'HTTP 401 · 身份验证失败，请检查访问令牌。',
  PLUGIN_ACCESS_DENIED: 'HTTP 403 · 当前账号或访问令牌没有读取权限。',
  PLUGIN_RUNTIME_UNAVAILABLE: 'Plugin runtime adapter could not be loaded.',
  PLUGIN_DOCTOR_FAILED: 'One or more plugin doctor checks failed.',
};

export class PluginDoctorError extends PluginError {
  constructor(readonly doctor: PluginDoctorResult) {
    super('PLUGIN_DOCTOR_FAILED', 'One or more plugin doctor checks failed.');
  }
}

function append<T>(buffer: T[], entry: T, limit: number): void {
  if (buffer.length === limit) buffer.shift();
  buffer.push(entry);
}

export class PluginRuntimeManager {
  private readonly plugins = new Map<string, Runtime>();
  private readonly invocations: PluginInvocation[] = [];
  private readonly running = new Map<string, ActivePluginCall>();
  private readonly activityWaiters = new Set<() => void>();
  private activityRevision = 0;

  activeCalls(): ActivePluginCall[] {
    return Array.from(this.running.values(), call => ({ ...call }));
  }

  private activityChanged() {
    this.activityRevision++;
    for (const notify of this.activityWaiters) notify();
  }

  // A bounded long poll lets the monitor follow short calls without polling diagnostics.
  async watchActivity(after?: number) {
    if (after === this.activityRevision) {
      await new Promise<void>(resolve => {
        const finish = () => {
          clearTimeout(timer);
          this.activityWaiters.delete(finish);
          resolve();
        };
        const timer = setTimeout(finish, 1000);
        this.activityWaiters.add(finish);
      });
    }
    return { revision: this.activityRevision, activeCalls: this.activeCalls() };
  }

  constructor(
    private readonly storage: PluginStorage,
    private readonly options: { threshold?: number; timeoutMs?: number; onInvocation?: (event: PluginInvocation) => void } = {},
  ) {}

  private failureLimit(id: string) {
    return this.options.threshold ?? (id === 'graphify' ? 5 : 3);
  }

  private readonly claims = new Set<string>();

  register(manifest: unknown, adapter: PluginRuntimeAdapter, enabledByDefault = false): void {
    const parsed = parseLoomPluginManifest(manifest);
    if (this.plugins.has(parsed.id)) throw new PluginError('INVALID_PLUGIN_MANIFEST', 'Duplicate plugin id.');
    const claims = new Set((parsed.capabilities ?? []).flatMap(cap =>
      typeof cap === 'string' ? [] : [cap.kind + ':' + cap.name]));
    for (const route of [parsed.navSlot?.route, parsed.workspaceRoute?.routeId]) {
      if (route) claims.add('route:' + route);
    }
    for (const skill of parsed.skills ?? []) claims.add('skill:' + skill.name);
    for (const claim of claims) {
      if (this.claims.has(claim)) throw new PluginError('INVALID_PLUGIN_MANIFEST', 'Duplicate registration: ' + claim);
    }
    const settings = this.storage.read(parsed.id, enabledByDefault);
    const failures = settings.statusFailure ? 0 : settings.failures ?? 0;
    for (const claim of claims) this.claims.add(claim);
    this.plugins.set(parsed.id, {
      manifest: parsed, adapter, enabledByDefault, open: failures >= this.failureLimit(parsed.id), failures, lastError: null,
      doctor: null, latencies: [], logs: [],
    });
  }

  has(id: string): boolean {
    return this.plugins.has(id);
  }

  abortActive(): void {
    for (const plugin of this.plugins.values()) plugin.active?.abort();
  }

  private get(id: string): Runtime {
    const plugin = this.plugins.get(id);
    if (!plugin) throw new PluginError('PLUGIN_NOT_FOUND', 'Plugin is not registered.');
    return plugin;
  }

  /** `global` means the plugin may run in the project-less service; everything else needs a workspace. */
  scope(id: string): 'global' | 'project' {
    return this.get(id).manifest.scope === 'global' ? 'global' : 'project';
  }

  private settings(plugin: Runtime): PluginSettings {
    // Project-scoped plugins never read or write global-service settings.
    if (this.storage.global && plugin.manifest.scope !== 'global') return { enabled: false, values: {} };
    return this.storage.read(plugin.manifest.id, plugin.enabledByDefault);
  }

  private refreshCircuit(plugin: Runtime): PluginSettings {
    const settings = this.settings(plugin);
    // Older daemons persisted cache probe errors as execution failures.
    const failures = settings.statusFailure ? 0 : settings.failures;
    if (failures !== undefined && failures !== plugin.failures) {
      plugin.failures = failures;
      plugin.open = plugin.failures >= this.failureLimit(plugin.manifest.id);
      plugin.lastError = plugin.failures ? new PluginError('PLUGIN_CALL_FAILED', 'Native plugin invocation failed.').failure() : null;
      this.log(plugin, 'Updated external failure count: ' + plugin.failures, plugin.lastError?.code);
    }
    return settings;
  }

  enabled(id: string): boolean {
    return this.settings(this.get(id)).enabled;
  }

  private config(plugin: Runtime, publicView: boolean): Record<string, PluginConfigValue> {
    const { values } = this.settings(plugin);
    const config: Record<string, PluginConfigValue> = Object.create(null);
    for (const field of plugin.manifest.configSchema ?? []) {
      const value = Object.hasOwn(values, field.key) ? values[field.key] : field.default;
      if (!isPluginConfigValue(field.type, value)) continue;
      config[field.key] = publicView && field.secret ? PLUGIN_SECRET_MASK : value;
    }
    return config;
  }

  configGet(id: string): PluginConfigResult {
    return { id, values: this.config(this.get(id), true) };
  }

  configSet(id: string, key: string, value: unknown, parseText = false): PluginConfigResult {
    const plugin = this.get(id);
    this.assertIdle(plugin);
    const field = plugin.manifest.configSchema?.find((item) => item.key === key);
    if (!field) throw new PluginError('PLUGIN_CONFIG_INVALID', 'Unknown configuration field.');
    if (parseText && typeof value === 'string') {
      if (field.type === 'boolean' && ['true', 'false'].includes(value)) value = value === 'true';
      else if (field.type === 'number' && /^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:e[+-]?\d+)?$/i.test(value)) value = Number(value);
    }
    if (!isPluginConfigValue(field.type, value) || (field.required && value === '')) {
      throw new PluginError('PLUGIN_CONFIG_INVALID', 'Value does not match the configuration schema.');
    }
    if (field.secret && value === PLUGIN_SECRET_MASK) {
      throw new PluginError('PLUGIN_CONFIG_INVALID', 'Enter the actual secret value.');
    }
    const settings = this.settings(plugin);
    this.storage.write(id, { ...settings, values: { ...settings.values, [key]: value } });
    plugin.doctor = null;
    return this.configGet(id);
  }

  list(stacks: ReadonlySet<string>): PluginListItem[] {
    return [...this.plugins.keys()].sort().map((id) => {
      const plugin = this.get(id);
      let settings: PluginSettings | undefined;
      try { settings = this.refreshCircuit(plugin); }
      catch (error) { if (!(error instanceof PluginError)) throw error; }
      const matchedStacks = plugin.manifest.recommendedForStacks.filter((stack) => stacks.has(stack));
      return {
        manifest: structuredClone(plugin.manifest), category: plugin.manifest.category, enabled: settings?.enabled ?? false,
        circuitOpen: plugin.open,
        doctor: plugin.doctor && { ...plugin.doctor }, recommended: matchedStacks.length > 0, matchedStacks,
      };
    });
  }

  state(id: string, cacheBytes = this.storage.measureCache(id)): PluginRuntimeState {
    const plugin = this.get(id);
    const { enabled } = this.refreshCircuit(plugin);
    const ordered = [...plugin.latencies].sort((a, b) => a - b);
    return {
      id,
      enabled, status: !enabled || (this.storage.global && plugin.manifest.scope !== 'global') ? 'disabled' : plugin.open ? 'circuit_open'
        : plugin.active && !plugin.active.signal.aborted ? 'running' : plugin.failures ? 'degraded' : 'idle',
      runtimeMode: plugin.manifest.runtimeMode, lastLatencyMs: plugin.latencies.at(-1) ?? null,
      p50LatencyMs: ordered[Math.ceil(ordered.length / 2) - 1] ?? null,
      cacheBytes, cachePath: this.storage.cachePath(id),
      consecutiveFailures: plugin.failures, lastError: plugin.lastError && { ...plugin.lastError },
    };
  }

  private unavailableState(id: string, error: unknown, cacheBytes = 0): PluginRuntimeState {
    const plugin = this.get(id);
    const failure = error instanceof PluginError ? error : new PluginError('PLUGIN_STORAGE_ERROR', 'Plugin status unavailable.');
    let enabled: boolean | undefined;
    try { enabled = this.refreshCircuit(plugin).enabled; }
    catch { /* Settings themselves are unavailable. Preserve the original read error. */ }
    return {
      id, enabled, status: enabled === false ? 'disabled' : plugin.open ? 'circuit_open' : 'degraded', runtimeMode: plugin.manifest.runtimeMode,
      lastLatencyMs: plugin.latencies.at(-1) ?? null, p50LatencyMs: null,
      cacheBytes, cachePath: this.storage.cachePath(id), consecutiveFailures: plugin.failures,
      lastError: failure.failure(),
    };
  }

  async statusAsync(prepareCache?: (id: string) => void): Promise<PluginStatusResult> {
    const states = await Promise.all([...this.plugins.keys()].sort().map(async id => {
      try {
        // A failed migration must not hide a readable current cache or other plugins.
        let migrationError: unknown;
        try { prepareCache?.(id); }
        catch (error) { migrationError = error; }
        const bytes = await this.storage.measureCacheAsync?.(id) ?? this.storage.measureCache(id);
        return migrationError ? this.unavailableState(id, migrationError, bytes) : this.state(id, bytes);
      } catch (error) { return this.unavailableState(id, error); }
    }));
    return this.summarize(states);
  }

  status(): PluginStatusResult {
    return this.summarize([...this.plugins.keys()].sort().map(id => {
      try { return this.state(id); }
      catch (error) { return this.unavailableState(id, error); }
    }));
  }

  private summarize(plugins: PluginRuntimeState[]): PluginStatusResult {
    const kpis: PluginStatusResult['kpis'] = {
      total: plugins.length, idle: 0, running: 0, degraded: 0, circuit_open: 0, disabled: 0, cacheBytes: 0,
    };
    for (const plugin of plugins) {
      kpis[plugin.status]++;
      kpis.cacheBytes += plugin.cacheBytes;
    }
    return { kpis, plugins, recentInvocations: structuredClone(this.invocations) };
  }

  logs(id: string, tail = 100): PluginLogEntry[] {
    if (!Number.isInteger(tail) || tail < 0 || tail > 500) {
      throw new PluginError('INVALID_PLUGIN_REQUEST', 'Log tail must be between 0 and 500.');
    }
    const logs = this.get(id).logs;
    return tail ? structuredClone(logs.slice(-tail)) : [];
  }

  private log(plugin: Runtime, message: string, code?: PluginErrorCode): void {
    append(plugin.logs, { timestamp: new Date().toISOString(), level: code ? 'error' : 'info', message, code }, 500);
  }

  private assertIdle(plugin: Runtime): void {
    if (plugin.active) throw new PluginError('PLUGIN_BUSY', 'Plugin already has an invocation in progress.');
  }

  private conflicts(plugin: Runtime, allowSwitch: boolean) {
    const id = plugin.manifest.id;
    const blockers = [...this.plugins.values()].filter(other => other !== plugin &&
      (plugin.manifest.conflictsWith?.includes(other.manifest.id) || other.manifest.conflictsWith?.includes(id)) &&
      this.settings(other).enabled).sort((a, b) => a.manifest.id.localeCompare(b.manifest.id));
    if (blockers.length && !allowSwitch) {
      throw new PluginError('PLUGIN_CONFLICT', 'Enabled plugins conflict with ' + id, blockers.map(other => ({
        target: id, enabled: other.manifest.id, reason: 'conflictsWith',
      })));
    }
    return blockers;
  }

  enable(id: string, setting: boolean, switchConflicts = false): PluginRuntimeState {
    const plugin = this.get(id);
    this.assertIdle(plugin);
    if (this.storage.global && plugin.manifest.scope !== 'global') {
      throw new PluginError('PLUGIN_DISABLED', '此插件需要先选择项目。');
    }
    const enabled = setting;
    const blockers = enabled ? this.conflicts(plugin, switchConflicts) : [];
    for (const other of blockers) this.assertIdle(other);
    const target = this.settings(plugin);
    const disabled = new Map<string, PluginSettings>();
    try {
      for (const other of blockers) {
        const before = this.settings(other);
        this.storage.write(other.manifest.id, { ...before, enabled: false });
        disabled.set(other.manifest.id, before);
      }
      const resetGraph = id === 'graphify' && !enabled;
      const next = { ...target, enabled, ...(resetGraph && { failures: 0 }) };
      this.storage.write(id, next);
      // Native and daemon calls share a counter stored separately from settings.
      if (resetGraph && target.failures && this.storage.writeFailures) {
        try { this.storage.writeFailures(id, next); }
        catch (error) {
          this.storage.write(id, target);
          throw error;
        }
      }
    } catch (error) {
      for (const [other, settings] of disabled) this.storage.write(other, settings);
      throw error;
    }
    for (const other of blockers) this.log(other, 'Disabled by explicit switch to ' + id);
    this.log(plugin, enabled ? 'Plugin enabled.' : 'Plugin disabled.');
    // The write has committed. A cache probe failure is a health warning.
    try { return this.state(id); }
    catch (error) { return this.unavailableState(id, error); }
  }

  clearCache(id: string): PluginRuntimeState {
    const plugin = this.get(id);
    this.assertIdle(plugin);
    this.storage.clearCache(id);
    this.log(plugin, 'Plugin cache cleared.');
    return this.state(id);
  }

  private persistFailures(plugin: Runtime, failures: number): void {
    if (plugin.failures === failures) return;
    plugin.failures = failures;
    const settings = this.settings(plugin);
    const next = { ...settings, failures, statusFailure: false };
    if (this.storage.writeFailures) this.storage.writeFailures(plugin.manifest.id, next);
    else this.storage.write(plugin.manifest.id, next);
  }

  recordLifecycleFailure(id: string, error: unknown): void {
    if (error instanceof PluginError && ['PLUGIN_STORAGE_ERROR', 'PLUGIN_STORAGE_UNSAFE', 'PLUGIN_TIMEOUT',
      'PLUGIN_PROCESS_EXIT', 'PLUGIN_CALL_FAILED'].includes(error.code)) this.recordFailure(this.get(id), error);
  }

  private recordFailure(plugin: Runtime, failure: PluginError): void {
    const failures = plugin.failures + 1;
    plugin.open = failures >= this.failureLimit(plugin.manifest.id);
    plugin.lastError = failure.failure();
    try { this.persistFailures(plugin, failures); }
    catch { this.log(plugin, 'Could not persist circuit state.', 'PLUGIN_STORAGE_ERROR'); }
    if (plugin.open) this.log(plugin, 'Plugin circuit opened.', 'PLUGIN_CIRCUIT_OPEN');
  }

  private reset(plugin: Runtime): void {
    plugin.open = false;
    this.persistFailures(plugin, 0);
    plugin.lastError = null;
  }

  async recover(id: string): Promise<PluginRuntimeState & { doctor: PluginDoctorResult }> {
    const plugin = this.get(id);
    this.assertIdle(plugin);
    this.refreshCircuit(plugin);
    this.reset(plugin);
    this.log(plugin, 'Plugin circuit reset.');
    const doctor = await this.doctor(id);
    return { ...this.state(id), doctor };
  }

  async restart(id: string): Promise<PluginRuntimeState> {
    const plugin = this.get(id);
    this.assertIdle(plugin);
    if (!this.refreshCircuit(plugin).enabled) throw new PluginError('PLUGIN_DISABLED', 'Plugin is disabled.');
    if (plugin.open) throw new PluginError('PLUGIN_CIRCUIT_OPEN', 'Recover the plugin first.');
    plugin.latencies = [];
    plugin.doctor = null;
    if (plugin.adapter.restart) {
      await this.execute(id, 'restart', 'runtime', plugin.adapter.restart.bind(plugin.adapter), { monitor: false });
    }
    this.reset(plugin);
    this.log(plugin, 'Plugin runtime restarted.');
    return this.state(id);
  }

  async doctor(id: string): Promise<PluginDoctorResult> {
    const plugin = this.get(id);
    return this.execute(id, 'doctor', 'operator', async (ctx) => {
      const secrets = (plugin.manifest.configSchema ?? []).filter((field) => field.secret)
        .map((field) => ctx.config[field.key]).filter((value): value is string => typeof value === 'string' && Boolean(value))
        .sort((a, b) => b.length - a.length);
      const mask = (text: string) => secrets.reduce((value, secret) => value.replaceAll(secret, PLUGIN_SECRET_MASK), text);
      const output = await plugin.adapter.doctor(ctx);
      ctx.signal.throwIfAborted();
      const checks = parsePluginDoctorChecks(output).map((check) => ({
        key: mask(check.key), label: mask(check.label), status: check.status,
        version: check.version && mask(check.version), detail: check.detail && mask(check.detail),
        installCmd: check.installCmd && mask(check.installCmd),
        ...(check.missingRequired && { missingRequired: check.missingRequired }),
      }));
      const summary = { pass: 0, warn: 0, fail: 0 };
      for (const check of checks) summary[check.status]++;
      const status = summary.fail ? 'fail' : summary.warn ? 'warn' : 'pass';
      plugin.doctor = { status, ...summary };
      const result = { id, status, checks, circuitOpen: plugin.open } satisfies PluginDoctorResult;
      if (status === 'fail') throw new PluginDoctorError(result);
      return result;
    }, {
      allowDisabled: true, diagnostic: true, monitor: false,
      // An adapter that reports a missing prerequisite completed its check.
      // Throws, malformed responses and timeouts still count as runtime faults.
      countFailure: error => !(error instanceof PluginDoctorError),
    });
  }

  /** Adapters execute plugin code across a process boundary and honor the abort signal. */
  async execute<T>(
    id: string, toolName: string, caller: string, run: (ctx: PluginRuntimeContext) => Promise<T>,
    options: {
      allowDisabled?: boolean; diagnostic?: boolean; testingConfig?: boolean; monitor?: boolean; timeoutMs?: number;
      progressBudgetMs?: number; batchSize?: number; countFailure?: (error: unknown) => boolean;
    } = {},
  ): Promise<T> {
    const plugin = this.get(id);
    const start = performance.now();
    const timestamp = new Date().toISOString();
    const record = (status: PluginInvocation['status'], summary: string) => {
      if (options.monitor === false) return;
      const invocation = {
        timestamp, pluginId: id, toolName, caller, durationMs: Math.round(performance.now() - start), status, summary,
      };
      append(this.invocations, invocation, 50);
      this.options.onInvocation?.(invocation);
    };
    try {
      if (this.storage.global && plugin.manifest.scope !== 'global') {
        throw new PluginError('PLUGIN_DISABLED', '此插件需要先选择项目才能运行。');
      }
      if (!this.refreshCircuit(plugin).enabled && !options.allowDisabled) throw new PluginError('PLUGIN_DISABLED', 'Plugin is disabled.');
      if (!options.allowDisabled) this.conflicts(plugin, false);
      if (plugin.open && !options.diagnostic) throw new PluginError('PLUGIN_CIRCUIT_OPEN', 'Plugin circuit is open. Recover it before retrying.');
      this.assertIdle(plugin);
    } catch (error) {
      if (error instanceof PluginError) record('blocked', error.message);
      throw error;
    }

    // A read-only doctor may inspect an open circuit. Only explicit recovery can reopen it for work.
    const inspectingOpen = plugin.open && options.diagnostic;
    const config = this.config(plugin, false);
    if (!options.allowDisabled && !options.testingConfig && plugin.manifest.configSchema?.some((field) =>
      field.required && (!Object.hasOwn(config, field.key) || config[field.key] === ''))) {
      throw new PluginError('PLUGIN_CONFIG_INVALID', 'Required plugin configuration is missing.');
    }
    const controller = new AbortController();
    plugin.active = controller;
    const finishActivity = () => {
      if (this.running.delete(id)) this.activityChanged();
    };
    if (options.monitor !== false) {
      this.running.set(id, { pluginId: id, toolName, caller });
      controller.signal.addEventListener('abort', finishActivity, { once: true });
      this.activityChanged();
    }
    // Desktop DBHub reads honor the configured query deadline. Graph builds
    // include interpreter discovery and publication of the external cache.
    const limit = id === 'quiteer-pilot' && ['upgrade', 'install-skill'].includes(toolName) ? 120_000
      : id === 'codegraph' && ['build', 'sync'].includes(toolName) ? 290_000
      : id === 'dbhub' && toolName === 'desktop_preview' ? 120_000 : id !== 'graphify' ? 30_000 : toolName === 'build' ? 420_000
      : ['query', 'god-nodes'].includes(toolName) ? 90_000 : 60_000;
    const timeoutMs = Math.min(options.timeoutMs ?? limit, this.options.timeoutMs ?? limit, limit);
    // A finite batch can span many individual calls. Keep the idle timeout and a
    // hard stop even if the adapter keeps reporting progress indefinitely.
    const items = options.batchSize ?? 0;
    const budgetMs = Number.isSafeInteger(items) && items > 0
      ? Math.min((1 + 2 * items) * timeoutMs, this.options.timeoutMs ?? 3_600_000, 3_600_000)
      : Math.min(options.progressBudgetMs ?? timeoutMs, this.options.timeoutMs ?? 300_000, 300_000);
    let reportProgress: (() => void) | undefined;
    const operation = Promise.resolve().then(async () => {
      const cachePath = this.storage.ensureCacheAsync ? await this.storage.ensureCacheAsync(id) : this.storage.ensureCache(id);
      controller.signal.throwIfAborted();
      if (performance.now() - start >= timeoutMs) throw new PluginError('PLUGIN_TIMEOUT', messages.PLUGIN_TIMEOUT!);
      return run({ config, cachePath, signal: controller.signal, ...(reportProgress && { reportProgress }) });
    });
    const release = () => { plugin.active = undefined; };
    let timer: ReturnType<typeof setTimeout> | undefined;
    let absoluteTimer: ReturnType<typeof setTimeout> | undefined;
    try {
      const timeout = new Promise<never>((_, reject) => {
        const expire = () => {
          reject(new PluginError('PLUGIN_TIMEOUT', messages.PLUGIN_TIMEOUT!));
          controller.abort();
        };
        timer = setTimeout(expire, timeoutMs);
        if (budgetMs > timeoutMs) {
          absoluteTimer = setTimeout(expire, budgetMs);
          reportProgress = () => {
            if (controller.signal.aborted || plugin.active !== controller) return;
            clearTimeout(timer);
            timer = setTimeout(expire, timeoutMs);
          };
        }
      });
      const result = await Promise.race([timeout, operation]);
      if (options.testingConfig) plugin.doctor = null;
      if (!inspectingOpen) this.reset(plugin);
      this.log(plugin, 'Plugin invocation completed.');
      record('success', 'Plugin invocation completed.');
      return result;
    } catch (error) {
      const code = error instanceof PluginError && Object.hasOwn(messages, error.code) ? error.code : 'PLUGIN_CALL_FAILED';
      const failure = new PluginError(code, messages[code]!);
      if (!inspectingOpen && options.countFailure?.(error) !== false) this.recordFailure(plugin, failure);
      this.log(plugin, failure.message, code);
      record('failed', failure.message);
      throw error instanceof PluginDoctorError ? error : failure;
    } finally {
      controller.signal.removeEventListener('abort', finishActivity);
      finishActivity();
      clearTimeout(timer);
      clearTimeout(absoluteTimer);
      // A timed-out process still owns its cache until the adapter confirms it has stopped.
      if (controller.signal.aborted) void operation.then(release, release);
      else release();
      append(plugin.latencies, Math.round(performance.now() - start), 100);
    }
  }
}
