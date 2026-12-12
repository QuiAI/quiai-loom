import { projectMarkers } from './useShadowBridge';
import { desktopRead } from '../modules/desktopRead';
import { pinLimit } from '../modules/navigation';
import { marketState } from '../modules/pluginMarketplace';
import { globalPluginMode } from '@shadow/protocol';
import { computed, shallowRef, watch } from 'vue';
import {
  createPluginMarketplaceApi,
  type MarketplaceOperation,
  type MarketplaceResult,
} from '../services/pluginMarketplaceApi';
import { metaFor, registeredPresetIds, type RolePreset } from '../modules/pluginCatalogMeta';

export type TabArrangement = 'pin' | 'up' | 'down';

export function usePluginMarketplace(projectRoot: () => string | undefined, api = createPluginMarketplaceApi()) {
  const result = shallowRef<Pick<MarketplaceResult, 'source' | 'snapshot'> | null>(null);
  const busy = shallowRef(false);
  const error = shallowRef('');
  const markers = shallowRef<string[]>([]);
  const stack = computed(() => [...markers.value, ...(result.value?.snapshot.stack ?? [])]);
  const plugins = computed(() => result.value?.snapshot.plugins ?? []);
  const runtimePlugins = computed(() => projectRoot() ? plugins.value
    : plugins.value.filter(plugin => globalPluginMode(plugin.id) === 'tool'));
  const workspaceTabs = computed(() => runtimePlugins.value.flatMap(plugin => {
    if (!plugin.enabled) return [];
    const meta = metaFor(plugin.id);
    const state = marketState(plugin);
    const notice = state.attention ? state.label : undefined;
    if (!meta && plugin.navSlot) return [{ id: 'plugin/' + plugin.navSlot.route, label: plugin.navSlot.title, notice }];
    return meta?.surface === 'tab' && meta.page
      ? [{ id: meta.page, label: meta.label, notice }] : [];
  }));
  const pins = shallowRef<string[]>([]);
  const order = shallowRef<string[]>([]);
  const sortedTabs = computed(() => {
    const ids = [...pins.value, ...order.value, ...workspaceTabs.value.map(t => t.id)];
    return [...workspaceTabs.value].sort((a,b) => ids.indexOf(a.id) - ids.indexOf(b.id));
  });
  function arrange(id: string, action: TabArrangement, visiblePins = pins.value) {
    if (action === 'pin') {
      if (!pins.value.includes(id) && pins.value.length >= pinLimit) return;
      pins.value = pins.value.includes(id) ? pins.value.filter(p => p !== id) : [id, ...pins.value];
      return;
    }
    const pinned = pins.value.includes(id);
    const list = pinned ? [...visiblePins] : sortedTabs.value.filter(t => !t.id.startsWith('sources-') && pins.value.includes(t.id) === pinned).map(t => t.id);
    const index = list.indexOf(id);
    const other = index + (action === 'up' ? -1 : 1);
    if (index < 0 || other < 0 || other >= list.length) return;
    [list[index], list[other]] = [list[other], list[index]];
    const pref = pinned ? pins : order;
    pref.value = [...list, ...pref.value.filter(p => !list.includes(p))];
  }
  let generation = 0;
  let polling = false;
  let workspaceGeneration = 0;

  async function run(operation: MarketplaceOperation): Promise<MarketplaceResult | undefined> {
    const root = projectRoot();
    if (root === undefined || busy.value) return;
    const current = ++generation;
    busy.value = true;
    error.value = '';
    try {
      const request = api.request(root, operation);
      const response = await (operation.action === 'snapshot'
        ? desktopRead(request, '本地服务暂时没有响应，请重新读取插件。') : request);
      if (current !== generation) return;
      result.value = { source: response.source, snapshot: response.snapshot };
      error.value = response.warning ?? '';
      return response;
    } catch (cause) {
      if (current === generation) error.value = cause instanceof Error ? cause.message : String(cause);
    } finally {
      if (current === generation) busy.value = false;
    }
  }

  function refresh() {
    return run({ action: 'snapshot' });
  }

  async function poll() {
    const root = projectRoot();
    if (root === undefined || polling || busy.value || result.value?.source !== 'ipc') return;
    const current = generation;
    polling = true;
    try {
      const response = await desktopRead(api.request(root, { action: 'snapshot' }), '本地服务暂时没有响应，请重新读取插件。');
      if (current === generation) {
        result.value = { source: response.source, snapshot: response.snapshot };
        error.value = '';
      }
    } catch (cause) {
      if (current === generation) error.value = cause instanceof Error ? cause.message : String(cause);
    } finally {
      polling = false;
    }
  }

  watch(projectRoot, root => {
    generation++;
    const workspace = ++workspaceGeneration;
    markers.value = [];
    if (root) void projectMarkers(root).then(items => {
      if (workspace === workspaceGeneration) markers.value = items;
    }).catch(() => { /* Fall back to the plugin catalog on older desktop builds. */ });
    busy.value = false;
    result.value = null;
    error.value = '';
    if (root !== undefined) void refresh();
  }, { immediate: true, flush: 'sync' });

  async function applyPreset(preset: RolePreset, append: boolean) {
    const root = projectRoot();
    if (busy.value || !root) return false;
    const workspace = workspaceGeneration;
    const targets = new Set(registeredPresetIds(preset, plugins.value));
    if (preset.plugins.length && !targets.size) return true;
    // Enable first so a failed dependency check does not remove the previous setup.
    const changes = plugins.value.filter(plugin => {
      const wanted = targets.has(plugin.id);
      return wanted ? !plugin.enabled : plugin.enabled && !append;
    }).sort((a, b) => Number(a.enabled) - Number(b.enabled));
    const failures: string[] = [];
    ++generation;
    busy.value = true;
    error.value = '';
    try {
      for (const plugin of changes) {
        if (workspace !== workspaceGeneration) return false;
        if (plugin.enabled && failures.length) break;
        try {
          const response = await api.request(root, { action: 'set-enabled', pluginId: plugin.id, enabled: !plugin.enabled });
          if (workspace !== workspaceGeneration) return false;
          result.value = { source: response.source, snapshot: response.snapshot };
          if (response.warning) failures.push(plugin.name + ' · ' + response.warning);
        } catch (cause) {
          failures.push(plugin.name + ' · ' + String(cause));
        }
      }
      if (workspace !== workspaceGeneration) return false;
      error.value = failures.join('\n');
      return !failures.length;
    } finally {
      if (workspace === workspaceGeneration) busy.value = false;
    }
  }

  const sentry = async (action: string, input?: Record<string, string>) => {
    const root = projectRoot();
    if (root === undefined) throw new Error('插件管理范围已变更，请重新打开。');
    return api.sentry(root, action, input);
  };
  return { stack, sentry, pins, order, sortedTabs, arrange, applyPreset, result, plugins, runtimePlugins, workspaceTabs, busy, error, run, refresh, poll, needsProject: computed(() => !projectRoot()) };
}

export type PluginMarketplace = ReturnType<typeof usePluginMarketplace>;
