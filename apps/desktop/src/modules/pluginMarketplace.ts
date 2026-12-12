import type { ConfigField, PluginEntry, RuntimeStatus, UiSurface } from '../services/pluginMarketplaceApi';
import { globalPluginMode } from '@shadow/protocol';
import { categories, metaFor } from './pluginCatalogMeta';

export const pluginSurfaces = {
  toggle: { level: 'L1', actions: 'inline' },
  drawer: { level: 'L2', actions: 'details' },
  'workspace-page': { level: 'L3', actions: 'workspace' },
} as const satisfies Record<UiSurface, { level: string; actions: string }>;

export const runtimeStates = {
  disabled: { label: '已停用', color: 'secondary' },
  running: { label: '运行中', color: 'success' },
  idle: { label: '空闲', color: 'secondary' },
  degraded: { label: '部分异常', color: 'warning' },
  'circuit_open': { label: '已暂停（可一键恢复）', color: 'destructive' },
} as const satisfies Record<RuntimeStatus, { label: string; color: string }>;

type ConflictPlugin = Pick<PluginEntry, 'id' | 'enabled' | 'conflictsWith'>;

export function conflictingPlugins<T extends ConflictPlugin>(target: ConflictPlugin, catalog: readonly T[]) {
  return catalog.filter(other => other.id !== target.id && other.enabled &&
    (target.conflictsWith?.includes(other.id) || other.conflictsWith?.includes(target.id)));
}

export function conflictNotice(target: ConflictPlugin, catalog: readonly ConflictPlugin[]): string | undefined {
  const blockers = conflictingPlugins(target, catalog);
  return blockers.length ? target.id + ' 与已启用的 ' + blockers.map(plugin => plugin.id).join('、') + ' 互斥（conflictsWith）。' : undefined;
}

export function pluginIssue(plugin: Pick<PluginEntry, 'status' | 'doctorStatus' | 'doctor' | 'lastError' | 'conflictNotice'> & { id?: string }) {
  if (plugin.status === 'circuit_open') return { kind: 'isolated', label: '已暂停', color: 'destructive' } as const;
  if (plugin.conflictNotice?.trim()) return { kind: 'conflict', label: '插件冲突', color: 'warning' } as const;
  if (plugin.lastError?.code === 'PLUGIN_DOCTOR_FAILED' || plugin.doctorStatus === 'fail' || plugin.doctor.some(check => check.status === 'missing')) {
    if (plugin.id === 'web-electron-verify') {
      const missing = plugin.doctor.filter(check => check.status === 'missing');
      if (missing.length && missing.every(check => check.id === 'cdp')) return;
      return { kind: 'doctor', label: missing.length ? '组件不可用' : '组件待复检', color: 'warning' } as const;
    }
    return { kind: 'doctor', label: '依赖待配置', color: 'warning' } as const;
  }
}

export function lanhuStorageError(plugin: PluginEntry) {
  return plugin.id === 'lanhu-design' && plugin.lastError?.code === 'PLUGIN_STORAGE_ERROR'
    ? plugin.lastError : undefined;
}

// A paused network adapter does not own the saved catalog or its local page previews.
export function lanhuLocalOnly(plugin: Pick<PluginEntry, 'id' | 'enabled' | 'status' | 'lastError' | 'conflictNotice'>) {
  return plugin.id === 'lanhu-design' && plugin.enabled && plugin.status === 'circuit_open'
    && !plugin.conflictNotice && plugin.lastError?.code !== 'PLUGIN_STORAGE_ERROR';
}

const catalogIcons: Readonly<Record<string, string>> = {
  'ai-harness': 'lucide:sparkles', 'quiteer-plugin-feishu-tables': 'lucide:table-2', 'lanhu-design': 'lucide:layers',
  'frontend-diagnostics': 'lucide:code-xml', 'flutter-dart': 'lucide:terminal', 'web-electron-verify': 'lucide:panels-top-left',
  'git-safety': 'lucide:shield-check', 'port-radar': 'lucide:network', 'sentry-observability': 'lucide:bell',
  context7: 'lucide:book-open', graphify: 'lucide:git-branch', dbhub: 'lucide:database',
};

export function catalogIcon(plugin: PluginEntry) {
  return Object.hasOwn(catalogIcons, plugin.id) ? catalogIcons[plugin.id] : plugin.icon;
}

export function requiresPluginWorkspace(plugin: PluginEntry) {
  return plugin.toggleScope === 'global' && globalPluginMode(plugin.id) === 'project';
}

export function marketState(plugin: PluginEntry) {
  const storage = lanhuStorageError(plugin);
  const issue = pluginIssue(plugin);
  const warning = { color: 'warning', attention: true } as const;
  if (storage) return { ...warning, label: '缓存异常', detail: storage.message };
  // A data conflict remains actionable even if the plugin cannot be enabled.
  if (requiresPluginWorkspace(plugin)) return { label: '仅限工作区', color: 'secondary', attention: false, detail: undefined } as const;
  if (!plugin.enabled) return { ...runtimeStates.disabled, attention: false, detail: undefined };
  if (lanhuLocalOnly(plugin)) {
    return { kind: 'isolated', label: '同步已暂停', color: 'secondary', attention: false, detail: '可查看本地原型' } as const;
  }
  if (issue) {
    if (issue.kind === 'doctor' && plugin.id === 'sentry-observability') {
      const access = plugin.doctor.find(check => check.id === 'issues' && check.status === 'missing');
      if (access) return { ...issue, label: '异常读取失败', attention: true, detail: access.message };
    }
    const detail = issue.kind === 'conflict' ? plugin.conflictNotice
      : issue.kind === 'doctor' ? plugin.doctor.find(check => check.status === 'missing')?.message ?? plugin.statusDetail
      : plugin.statusDetail;
    return { ...issue, detail, attention: true };
  }
  if (plugin.status === 'degraded') return { ...warning, label: '部分异常', detail: plugin.statusDetail };
  // Warnings are advisory. An idle runtime alone does not establish readiness.
  const state = plugin.status === 'idle' ? { label: '已启用', color: 'secondary' } as const : runtimeStates[plugin.status];
  return { ...state, attention: false, detail: undefined };
}

export type MarketFilter = 'all' | 'enabled' | 'disabled' | 'attention' | 'recommended';

export function matchMarketPlugin(plugin: PluginEntry, query: string, filter: MarketFilter): boolean {
  if (requiresPluginWorkspace(plugin) && filter !== 'all') return false;
  if (filter === 'enabled' && !plugin.enabled) return false;
  if (filter === 'disabled' && plugin.enabled) return false;
  if (filter === 'attention' && !marketState(plugin).attention) return false;
  if (filter === 'recommended' && !plugin.recommended) return false;
  const meta = metaFor(plugin.id);
  const term = query.trim().toLowerCase();
  return !term || [plugin.name, plugin.id, plugin.description, plugin.category, categories[plugin.category], meta?.label, meta?.keywords]
    .some(text => text?.toLowerCase().includes(term));
}

export function workspacePageTabs(plugins: readonly PluginEntry[]) {
  return plugins.flatMap(plugin => plugin.enabled && plugin.uiSurface === 'workspace-page' && plugin.workspacePage
    ? [plugin.workspacePage]
    : []);
}

export function installChecks(plugin: PluginEntry) {
  return plugin.doctor.filter(check => check.status === 'missing' && check.installCommand);
}

export function inputType(field: ConfigField, revealed: boolean): 'number' | 'password' | 'text' {
  if (field.type === 'number') return 'number';
  return field.type === 'string' && field.secret && !revealed ? 'password' : 'text';
}

export function runtimeAction(plugin: PluginEntry) {
  if (!plugin.enabled) return null;
  return plugin.status === 'circuit_open'
    ? { action: 'recover', label: '一键恢复' } as const
    : { action: 'restart', label: '重启' } as const;
}

export function formatBytes(bytes: number): string {
  if (bytes === 0) return '0 MB';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const power = Math.min(units.length - 1, Math.max(0, Math.floor(Math.log(bytes) / Math.log(1024))));
  return `${(bytes / 1024 ** power).toFixed(power ? 1 : 0)} ${units[power]}`;
}

export function historyPluginDisabled(
  row: { project: string; pluginId?: string }, current: string,
  plugins: ReadonlyMap<string, { enabled: boolean }>,
): boolean {
  return !!current && row.project === current && !!row.pluginId && plugins.get(row.pluginId)?.enabled === false;
}
