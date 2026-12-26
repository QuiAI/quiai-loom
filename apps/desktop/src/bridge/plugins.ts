import type { PluginDoctorResult, PluginDoctorStatus } from '@quiai/loom-protocol';
import { Channel, invoke } from '@tauri-apps/api/core';
import type { AsyncState } from './types';

function errText(err: unknown): string {
  if (err instanceof Error) return err.message;
  if (err && typeof err === 'object') {
    const o = err as Record<string, unknown>;
    if (typeof o.message === 'string') return o.message;
    if (typeof o.error === 'string') return o.error;
  }
  return typeof err === 'string' ? err : JSON.stringify(err);
}

export interface PluginConfigSchemaField {
  key: string;
  label?: string;
  type?: 'string' | 'number' | 'boolean' | string;
  secret?: boolean;
  required?: boolean;
  default?: unknown;
}

export interface MarketplacePlugin {
  id: string;
  name: string;
  version?: string;
  category?: string;
  description?: string;
  enabled: boolean;
  recommended: boolean;
  scope?: 'global' | 'project';
  directoryError?: string;
  runtimeMode?: string;
  status?: string;
  circuitOpen?: boolean;
  doctorStatus?: PluginDoctorStatus;
  conflictsWith?: string[];
  matchedStacks: string[];
  configSchema?: PluginConfigSchemaField[];
}

function unwrapResult(raw: unknown): Record<string, unknown> {
  const obj = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  if (obj.ok === false) {
    if (obj.code === 'PLUGIN_CIRCUIT_OPEN') throw new Error('插件已熔断，请在插件详情页自检后解除熔断。');
    if (obj.code === 'PLUGIN_BUSY') throw new Error('插件正在执行其他操作，请稍后重试。');
    throw new Error(errText(obj.error ?? obj.message ?? obj));
  }
  if (obj.result && typeof obj.result === 'object') {
    return obj.result as Record<string, unknown>;
  }
  return obj;
}

export interface ResourceProgress {
  stage: 'download' | 'extract' | 'verify' | 'dependencies' | 'probe';
  percent?: number;
  part?: number;
  parts?: number;
}

export const pluginsBridge = {
  async resources(action: 'status' | 'install' | 'cancel', id?: string, onProgress?: (event: ResourceProgress) => void) {
    const progress = onProgress ? new Channel<string>(line => onProgress(JSON.parse(line))) : null;
    const raw = await invoke<string>('plugin_resources', { action, id, progress });
    const result = unwrapResult(JSON.parse(raw));
    if (!Array.isArray(result.items)) throw new Error('运行组件状态返回异常。');
    return result.items as Array<{ id: string; target: string; available?: string; version?: string }>;
  },

  async list(projectRoot: string): Promise<AsyncState<MarketplacePlugin[]>> {
    try {
      const raw = await invoke<unknown>('plugin_list', { projectRoot });
      const res = unwrapResult(raw);
      const items = Array.isArray(res)
        ? res
        : Array.isArray(res.plugins)
          ? res.plugins
          : Array.isArray(res.items)
            ? res.items
            : Array.isArray(raw)
              ? raw
              : null;
      if (!items) return { status: 'error', error: '插件列表返回结构无效' };
      if (items.length === 0) return { status: 'empty', message: '暂无可用插件' };
      return {
        status: 'ready',
        data: items.map((entry, idx) => {
          const r = (entry && typeof entry === 'object' ? entry : {}) as Record<string, unknown>;
          const m = (r.manifest && typeof r.manifest === 'object' ? r.manifest : r) as Record<
            string,
            unknown
          >;
          const st = (r.state && typeof r.state === 'object' ? r.state : {}) as Record<
            string,
            unknown
          >;
          return {
            id: String(m.id ?? r.id ?? `plugin-${idx}`),
            name: String(m.displayName ?? m.name ?? m.id ?? 'Unknown'),
            version: typeof m.version === 'string' ? m.version : undefined,
            category: typeof m.category === 'string' ? m.category : undefined,
            description: typeof m.description === 'string' ? m.description : undefined,
            enabled: st.status !== 'disabled' && (r.enabled ?? true) === true,
            recommended: Boolean(r.recommended ?? false),
            scope: m.scope === 'global' ? 'global' : 'project',
            runtimeMode: typeof m.runtimeMode === 'string' ? m.runtimeMode : undefined,
            circuitOpen: r.circuitOpen === true || st.status === 'circuit_open',
            doctorStatus: (r.doctor as PluginDoctorResult | null)?.status,
            status: r.circuitOpen === true ? 'circuit_open' : typeof st.status === 'string' ? st.status : undefined,
            configSchema: Array.isArray(m.configSchema)
              ? (m.configSchema as PluginConfigSchemaField[])
              : undefined,
            conflictsWith: Array.isArray(m.conflictsWith) ? m.conflictsWith.map(String) : [],
            matchedStacks: Array.isArray(r.matchedStacks)
              ? r.matchedStacks.map(String)
              : [],
          };
        }),
      };
    } catch (err) {
      return { status: 'error', error: errText(err) };
    }
  },

  async setEnabled(projectRoot: string, id: string, enable: boolean, switchConflicts = false) {
    const cmd = enable ? 'plugin_enable' : 'plugin_disable';
    const raw = await invoke<{ ok: boolean; toggle?: { workspaceUpdated: boolean; enabled: boolean };
      doctor?: PluginDoctorResult; message?: string }>(cmd, { projectRoot, id, ...(enable && { switchConflicts }) });
    // A saved switch can outlive a failed Harness sync. Keep both messages visible.
    if (enable && raw.ok === false && raw.toggle?.workspaceUpdated && raw.toggle.enabled) {
      return { report: raw.doctor, warning: raw.message ?? '插件已启用，未能完成检查。' };
    }
    const result = unwrapResult(raw);
    return { report: result.doctor as PluginDoctorResult | undefined, warning: undefined };
  },

  async doctor(projectRoot: string, id: string): Promise<PluginDoctorResult> {
    const raw = await invoke<{ ok: boolean; doctor?: PluginDoctorResult }>('plugin_doctor', { projectRoot, id });
    const report = raw.ok === false && raw.doctor ? raw.doctor : unwrapResult(raw);
    if (!Array.isArray(report.checks)) throw new Error('插件没有返回有效的依赖检查结果。');
    return report as PluginDoctorResult;
  },

  async configGet(projectRoot: string, id: string): Promise<Record<string, unknown>> {
    return unwrapResult(await invoke<unknown>('plugin_config_get', { projectRoot, id }));
  },

  async configSet(
    projectRoot: string,
    id: string,
    values: Record<string, unknown>,
  ): Promise<Record<string, unknown>> {
    // The native command writes one key at a time, so apply the form's values in order.
    let last: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(values)) {
      last = unwrapResult(await invoke<unknown>('plugin_config_set', { projectRoot, id, key, value }));
    }
    return last;
  },

  async logs(projectRoot: string, id: string): Promise<Record<string, unknown>> {
    return unwrapResult(await invoke<unknown>('plugin_logs', { projectRoot, id }));
  },

  async restart(projectRoot: string, id: string): Promise<void> {
    unwrapResult(await invoke<unknown>('plugin_restart', { projectRoot, id }));
  },

  async recover(projectRoot: string, id: string) {
    const raw = await invoke<unknown>('plugin_recover', { projectRoot, id });
    const obj = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
    // Recovery resets the circuit before running doctor; a failing doctor report does not undo it.
    const report = obj.ok === false && obj.doctor ? obj.doctor : unwrapResult(raw).doctor;
    return { passed: obj.ok !== false, report };
  },

  async clearCache(projectRoot: string, id: string): Promise<void> {
    unwrapResult(await invoke<unknown>('plugin_cache_clear', { projectRoot, id }));
  },

  async pluginData<T = Record<string, unknown>>(
    projectRoot: string,
    id: string,
    input: Record<string, unknown>,
  ): Promise<T> {
    const raw = await invoke<unknown>('plugin_data', { projectRoot, id, input });
    return unwrapResult(raw) as T;
  },

  async sentryAction<T = Record<string, unknown>>(
    projectRoot: string,
    action: string,
    input?: Record<string, unknown>,
  ): Promise<T> {
    const raw = await invoke<unknown>('plugin_sentry', {
      projectRoot,
      action,
      input: input ?? null,
    });
    return unwrapResult(raw) as T;
  },
};
