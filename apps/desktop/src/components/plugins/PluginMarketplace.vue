<script setup lang="ts">
import { pinLimit } from '../../modules/navigation';
import { conflictingPlugins, lanhuStorageError } from '../../modules/pluginMarketplace';
import { globalPluginMode, type QuiteerPluginManifest } from '@shadow/protocol';
import { manageResource, resourceChanged } from '../../services/pluginResources';
import { pluginIcon } from './pluginIcons';
import { pluginMessage, recoveryNotice, type PluginDetailView } from './pluginHealth';
import { computed, onMounted, onUnmounted, shallowRef, watch, nextTick, useTemplateRef } from 'vue';
import { SAlert, SButton, SCard, SDialog, SEmpty, SIcon, SInput, SSelect, STag } from '@vean/ui';
import { discoverExternalPlugins } from '../../composables/useShadowBridge';
import { metaFor } from '../../modules/pluginCatalogMeta';
import type { PluginMarketplace } from '../../composables/usePluginMarketplace';
import type { MarketplaceOperation, PluginConfig, PluginDetails, PluginLog } from '../../services/pluginMarketplaceApi';
import type { ConfirmationRequest } from '../ConfirmActionDialog.vue';
import PluginDetailPage from './PluginDetailPage.vue';
import PluginMarketplaceView from './PluginMarketplaceView.vue';
import PluginOperations from './PluginOperations.vue';
import './pluginMarketplace.css';

const props = defineProps<{
  marketplace: PluginMarketplace;
  projectMarket?: PluginMarketplace;
  projectLabel: string;
  runtime: boolean;
  detailId?: string;
  scope: string;
  scopeRoot: string;
  scopeItems: { value: string; label: string }[];
  current: boolean;
  localOverrides: string[];
}>();
const emit = defineEmits<{
  globalConfig: [id: string]; inspect: [id: string]; closed: []; workspace: [page: string, currentScope?: boolean];
  scope: [value: string]; defaultsChanged: [];
  copy: [value: string, label: string];
  confirm: [request: ConfirmationRequest];
  notify: [message: string];
}>();

const { result, runtimePlugins, refresh } = props.marketplace;
const global = props.marketplace.needsProject;
const scopeName = computed(() => props.scopeItems.find(item => item.value === props.scope)?.label ?? props.scope);
// The global catalog may show project-only cards. Keep each operation, including
// conflict checks and detail actions, on the same service as its card.
function marketFor(id?: string) {
  return id && props.projectMarket && globalPluginMode(id) === 'project' ? props.projectMarket : props.marketplace;
}
function scopeFor(id?: string) {
  return marketFor(id) === props.projectMarket ? props.projectLabel : scopeName.value;
}
function run(operation: MarketplaceOperation) {
  return marketFor('pluginId' in operation ? operation.pluginId : undefined).run(operation);
}
const busy = computed(() => props.marketplace.busy.value || !!props.projectMarket?.busy.value);
const catalog = computed(() => {
  const snapshot = result.value?.snapshot;
  if (!snapshot || !props.projectMarket) return snapshot;
  const local = new Map(props.projectMarket.plugins.value.map(plugin => [plugin.id, plugin]));
  return { ...snapshot, plugins: snapshot.plugins.map(plugin =>
    globalPluginMode(plugin.id) === 'project' ? local.get(plugin.id) ?? plugin : plugin) };
});
const plugins = computed(() => catalog.value?.plugins ?? []);
const runtimeSnapshot = computed(() => {
  const snapshot = result.value?.snapshot;
  return snapshot?.global ? { ...snapshot, plugins: runtimePlugins.value, kpis: undefined } : snapshot;
});
const enabledCount = computed(() => runtimePlugins.value.filter(plugin => plugin.enabled).length);
const storageWarning = computed(() => plugins.value.find(lanhuStorageError)?.lastError);
const operationErrors = computed(() => {
  const warning = storageWarning.value;
  const duplicate = warning && `lanhu-design · ${warning.code}：${warning.message}`;
  const projectError = props.projectMarket?.error.value;
  return [props.marketplace.error.value, projectError && `「${props.projectLabel}」${projectError}`]
    .join('\n').split('\n').filter(line => line && line !== duplicate);
});
const query = shallowRef('');
const refreshing = shallowRef(false);
const checking = shallowRef(false);
const discovered = shallowRef<QuiteerPluginManifest[]>([]);
const discoveryError = shallowRef('');
const detailsTarget = shallowRef<{ id: string; view: PluginDetailView }>();
const detailsPlugin = computed(() => plugins.value.find(plugin => plugin.id === detailsTarget.value?.id));
const detailMarket = computed(() => marketFor(detailsTarget.value?.id));
const details = shallowRef<PluginDetails>();
const logTarget = shallowRef<{ name: string; rows?: PluginLog[] }>();
const mainArea = useTemplateRef<HTMLElement>('mainArea');
let detailTrigger: HTMLElement | undefined;
let listScrollTop = 0;
let workspaceVersion = 0;
onUnmounted(() => {
  workspaceVersion++;
  detailsTarget.value = undefined;
});

function canvas() {
  return mainArea.value?.closest<HTMLElement>('.desktop-canvas');
}

async function discover() {
  discoveryError.value = '';
  try {
    discovered.value = await discoverExternalPlugins();
  } catch {
    discoveryError.value = '无法读取本地插件清单。';
  }
}

async function refreshView() {
  void manageResource('status');
  if (refreshing.value || busy.value) return;
  refreshing.value = true;
  try {
    const [response, project] = await Promise.all([refresh(), props.projectMarket?.refresh(), props.runtime ? undefined : discover()]);
    if (response && !response.warning && (!props.projectMarket || project && !project.warning) && !discoveryError.value) {
      emit('notify', props.runtime ? '运行状态已刷新' : '插件列表已刷新');
    }
  } finally {
    refreshing.value = false;
  }
}

async function checkAll() {
  checking.value = true;
  try {
    await runAndNotify({ action: 'doctor', enabledOnly: true, disableMissing: true }, '已启用插件体检完成');
  } finally {
    checking.value = false;
  }
}

async function runAndNotify(operation: MarketplaceOperation, message: string) {
  const id = 'pluginId' in operation ? operation.pluginId : undefined;
  const response = await run(operation);
  if (!response) return;
  const disabled = response.disabledMissing ?? [];
  if (response.snapshot.global && (operation.action === 'set-enabled' || disabled.length)) emit('defaultsChanged');
  if (disabled.length) {
    const names = response.snapshot.plugins.filter(plugin => disabled.includes(plugin.id)).map(plugin => plugin.name);
    emit('notify', '「' + scopeFor(id) + '」已停用缺少必需项的插件 ' + names.join('、'));
  } else if (!response.warning) {
    emit('notify', response.source === 'mock' ? '演示 · ' + message : message);
  }
  return response;
}

async function recover(pluginId: string) {
  const response = await run({ action: 'recover', pluginId });
  if (!response || response.warning) return;
  // The circuit reset and the first real invocation are independent.
  const message = recoveryNotice(response.snapshot.plugins.find(plugin => plugin.id === pluginId));
  emit('notify', response.source === 'mock' ? `演示 · ${message}` : message);
}

function setEnabled(id: string, enabled: boolean) {
  const market = marketFor(id);
  const target = market.plugins.value.find(plugin => plugin.id === id);
  if (!target) return;
  const blockers = conflictingPlugins(target, market.plugins.value);
  if (enabled && blockers.length) {
    const version = workspaceVersion;
    emit('confirm', {
      title: '切换互斥插件？',
      message: '在「' + scopeFor(id) + '」启用 ' + target.name + ' 将停用 ' + blockers.map(plugin => plugin.name).join('、'),
      confirmLabel: '确认切换', danger: true,
      onConfirm: async () => {
        if (version === workspaceVersion) await runAndNotify({ action: 'set-enabled', pluginId: id, enabled, switchConflicts: true }, '插件已切换');
      },
    });
    return;
  }
  return runAndNotify({ action: 'set-enabled', pluginId: id, enabled },
    '「' + scopeFor(id) + '」已' + (enabled ? '启用 ' : '停用 ') + target.name
      + (market.needsProject.value && props.localOverrides.includes(id) ? '。当前工作区已单独设置，保持不变。' : ''));
}

function inherit(pluginId: string) {
  return runAndNotify({ action: 'inherit', pluginId }, '已改为跟随全局开关');
}

async function loadDetails(target = detailsTarget.value) {
  if (!target) return;
  const response = await run({ action: 'details', pluginId: target.id });
  if (detailsTarget.value === target && response) details.value = response.details;
}

async function openDetails(id: string, initialView: PluginDetailView) {
  if (id === 'sentry-observability' && props.scopeRoot) {
    emit('globalConfig', id);
    return;
  }
  if (marketFor(id).needsProject.value && globalPluginMode(id) !== 'tool') {
    emit('notify', '请先选择工作区，再查看插件详情。');
    emit('closed');
    return;
  }
  const target = { id, view: initialView };
  if (!detailsTarget.value) {
    listScrollTop = canvas()?.scrollTop ?? 0;
    const trigger = document.activeElement;
    detailTrigger = trigger instanceof HTMLElement && mainArea.value?.contains(trigger) ? trigger : undefined;
  }
  details.value = undefined;
  detailsTarget.value = target;
  if (props.current || marketFor(id) === props.projectMarket) emit('inspect', id);
  void nextTick(() => {
    if (detailsTarget.value === target) canvas()?.scrollTo({ top: 0 });
  });
  await loadDetails(target);
  if (initialView !== 'doctor') return;
  const plugin = detailsPlugin.value;
  if (detailsTarget.value === target && details.value && plugin && plugin.status !== 'circuit_open' && !lanhuStorageError(plugin)) {
    await runAndNotify({ action: 'doctor', pluginId: id, disableMissing: true }, '环境体检完成');
  }
}

function closeDetails() {
  emit('closed');
  detailsTarget.value = undefined;
  details.value = undefined;
  const trigger = detailTrigger;
  detailTrigger = undefined;
  void nextTick(() => {
    if (detailsTarget.value) return;
    const focus = trigger?.isConnected ? trigger : mainArea.value?.querySelector<HTMLElement>('h1');
    focus?.focus({ preventScroll: true });
    canvas()?.scrollTo({ top: listScrollTop });
  });
}

async function updateDetails(operation: MarketplaceOperation, message: string) {
  const target = detailsTarget.value;
  if (!target) return;
  const response = await runAndNotify(operation, message);
  if (response && detailsTarget.value === target) {
    // Sync refreshes status without overwriting an unsaved configuration draft.
    if (operation.action === 'sync-ai-tools' && response.details && details.value) {
      details.value = { ...details.value, aiTools: response.details.aiTools };
    } else if (operation.action === 'save-config') {
      details.value = response.details;
    }
  }
}

function saveConfig(config: PluginConfig) {
  const plugin = detailsPlugin.value;
  if (plugin) void updateDetails({ action: 'save-config', pluginId: plugin.id, config }, '已保存插件配置');
}

function syncTools() {
  const plugin = detailsPlugin.value;
  if (plugin) void updateDetails({ action: 'sync-ai-tools', pluginId: plugin.id }, '已同步 AI 工具配置');
}

function clearCache() {
  const target = detailsTarget.value;
  const plugin = detailsPlugin.value;
  if (!target || !plugin || lanhuStorageError(plugin)) return;
  emit('confirm', {
    title: `清理 ${plugin.name} 的外部缓存？`,
    message: '「' + scopeFor(plugin.id) + '」的该插件缓存将被删除，下次运行时可重新生成。',
    confirmLabel: '清理缓存',
    danger: true,
    onConfirm: async () => {
      if (detailsTarget.value !== target || !detailsPlugin.value || lanhuStorageError(detailsPlugin.value)) return;
      await runAndNotify({ action: 'clear-cache', pluginId: target.id }, '外部缓存已清理');
    },
  });
}

async function openLogs(id: string) {
  const plugin = plugins.value.find(entry => entry.id === id);
  if (!plugin) return;
  const response = await run({ action: 'logs', pluginId: id });
  if (response) logTarget.value = { name: plugin.name, rows: response.logs };
}

watch([() => props.detailId, () => Boolean(result.value)], ([id, ready]) => {
  if (id && ready) void openDetails(id, 'details');
}, { immediate: true });
watch(resourceChanged, (change) => {
  if (!change || busy.value) return;
  const plugin = marketFor(change.id).runtimePlugins.value.find(entry => entry.id === change.id);
  if (plugin?.enabled && plugin.status !== 'circuit_open') void run({ action: 'doctor', pluginId: plugin.id });
});
onMounted(() => {
  void manageResource('status');
  if (!result.value && !busy.value) void refresh();
  if (!props.runtime) void discover();
});
watch(() => result.value?.source, (source, previous) => {
  if (!previous || source === previous) return;
  workspaceVersion++;
  if (detailsTarget.value) closeDetails();
  logTarget.value = undefined;
}, { flush: 'sync' });
</script>

<template>
  <section ref="mainArea" class="page-content marketplace-page" :aria-label="runtime ? '运行态' : '插件中心'" :aria-busy="busy">
    <header v-if="!detailsPlugin" class="loom-page-heading marketplace-top">
      <div class="marketplace-top-title">
        <h1 tabindex="-1">{{ runtime ? '运行态' : '插件市场' }}</h1>
        <small v-if="!runtime && result">{{ projectMarket ? '全局' : '' }}已启用 {{ enabledCount }} 项</small>
        <STag v-if="result?.source === 'mock'" color="warning" variant="soft" size="md" title="操作仅作用于当前会话的演示状态">演示数据</STag>
      </div>
      <div class="marketplace-actions marketplace-top-actions">
        <SInput v-if="!runtime && result" v-model="query" clearable size="sm" class="marketplace-search" placeholder="搜索名称、ID 或功能"
          :control-props="{ 'aria-label': '搜索插件' }">
          <template #leading><SIcon :icon="pluginIcon('lucide:search')" aria-hidden="true" /></template>
        </SInput>
        <SButton v-if="!runtime" size="sm" color="primary" :disabled="busy || !enabledCount" title="体检会在当前范围停用缺少必需组件或必填配置的插件" @click="checkAll">
          <SIcon :icon="pluginIcon('lucide:activity')" aria-hidden="true" /> {{ checking ? '体检中…' : projectMarket ? '体检全局已启用插件' : '体检已启用插件' }}
        </SButton>
        <SButton size="sm" variant="outline" color="secondary" :disabled="busy || refreshing" @click="refreshView">
          <SIcon :icon="pluginIcon('lucide:refresh-cw')" aria-hidden="true" /> {{ refreshing ? '刷新中…' : runtime ? '刷新状态' : '刷新插件' }}
        </SButton>
      </div>
    </header>

    <section v-if="!runtime && !detailsPlugin" class="marketplace-scope" aria-label="管理范围">
      <strong>管理范围</strong>
      <SSelect :show-trigger-icon="false" :model-value="scope" :items="scopeItems" :disabled="busy" size="sm" class="marketplace-scope-picker"
        :trigger-props="{ 'aria-label': '插件管理范围', title: global ? '全局' : scope }"
        @update:model-value="value => emit('scope', String(value))" />
      <small v-if="projectMarket">全局开关不影响单独设置。标有工作区的插件仅修改对应目录。</small>
      <small v-else-if="global">修改所有工作区的默认开关。单独设置过的工作区不受影响。</small>
      <small v-else>只修改所选目录的开关。可在「插件详情」中改回跟随全局。</small>
      <SButton v-if="scopeItems.length === 1" size="sm" variant="ghost" @click="emit('workspace', 'workspaces')">添加工作区</SButton>
    </section>

    <details v-if="operationErrors.length > 1 && !detailsPlugin" class="marketplace-errors" role="alert">
      <summary>有 {{ operationErrors.length }} 条操作提示，展开查看</summary>
      <p>{{ operationErrors.join('\n') }}</p>
    </details>
    <SAlert v-else-if="operationErrors.length && !detailsPlugin" size="sm" color="destructive"
      :title="runtime ? '运行态操作未完成' : '插件操作未完成'" :description="pluginMessage(operationErrors[0])" role="alert" />
    <details v-if="operationErrors.length === 1 && !detailsPlugin && operationErrors[0] !== pluginMessage(operationErrors[0])">
      <summary>查看技术详情</summary>{{ operationErrors[0] }}
    </details>
    <SButton v-if="!busy && !result && operationErrors.length" size="sm" @click="refresh()">重新读取插件</SButton>
    <p v-if="busy && !result" role="status">正在读取插件目录…</p>
    <template v-if="result">
      <template v-if="!runtime">
        <KeepAlive :max="1">
          <PluginMarketplaceView :stack="marketplace.stack.value" v-if="!detailsPlugin && catalog" v-model:query="query" :snapshot="catalog" :busy="busy" :current="current"
            :project-label="projectMarket ? projectLabel : undefined"
            @apply="marketplace.applyPreset" @toggle="setEnabled" @open="openDetails"
            @recover="recover" @workspace="page => emit('workspace', page)" />
        </KeepAlive>
        <SAlert v-if="discoveryError && !detailsPlugin" color="warning" :title="pluginMessage(discoveryError)" />
        <SCard v-if="discovered.length && !detailsPlugin" :scrollable="false" class="marketplace-discovered">
          <details>
            <summary><h2>已发现插件 ({{ discovered.length }})</h2></summary>
            <ul>
              <li v-for="plugin in discovered" :key="plugin.id">
                <div class="marketplace-row"><strong>{{ plugin.name }}</strong><STag size="md" variant="soft" color="secondary">v{{ plugin.version }}</STag></div>
                <p>{{ pluginMessage(plugin.description) }}</p>
              </li>
            </ul>
          </details>
        </SCard>
      </template>
      <KeepAlive v-else :max="1">
        <PluginOperations v-if="!detailsPlugin && runtimeSnapshot" :snapshot="runtimeSnapshot" :busy="busy" @logs="openLogs" @open="openDetails"
          @action="(pluginId, action) => action === 'recover' ? recover(pluginId) : runAndNotify({ action, pluginId }, '插件已重启')" />
      </KeepAlive>
    </template>

    <PluginDetailPage v-if="detailsPlugin && detailsTarget" :key="detailsPlugin.id" :scope-root="scopeRoot" :plugin="detailsPlugin" :details="details"
      :initial-view="detailsTarget.view" :scope-name="scopeFor(detailsPlugin.id)" :current="current || detailMarket === projectMarket" :runtime="runtime" :pin-full="detailMarket.pins.value.length >= pinLimit" :pinned="detailMarket.pins.value.includes(metaFor(detailsPlugin.id)?.page ?? '')"
      @pin="detailMarket.arrange(metaFor(detailsPlugin!.id)!.page!, 'pin')" @workspace="page => emit('workspace', page, current || detailMarket === projectMarket)"
      @recover="recover" @logs="openLogs(detailsPlugin!.id)" @restart="runAndNotify({action:'restart', pluginId:detailsPlugin!.id}, '插件已重启')"
      :busy="busy" :error="detailMarket.error.value" @close="closeDetails"
      @toggle="enabled => setEnabled(detailsPlugin!.id, enabled)"
      @inherit="inherit(detailsPlugin!.id)"
      @doctor="runAndNotify({ action: 'doctor', pluginId: detailsPlugin.id, disableMissing: true }, '环境体检完成')"
      @save="saveConfig" @sync="syncTools" @clear="clearCache" @retry="() => loadDetails()"
      @copy="(value, label) => emit('copy', value, label)">
      <slot :id="detailsPlugin.id" />
    </PluginDetailPage>

    <SDialog :open="Boolean(logTarget)" :title="logTarget ? `${logTarget.name} · 运行日志` : undefined"
      class="marketplace-log-viewer" @update:open="open => { if (!open) logTarget = undefined; }">
      <template #close="{ close }">
        <SButton type="button" variant="ghost" color="secondary" size="sm" aria-label="关闭运行日志" @click="close">
          <SIcon :icon="pluginIcon('lucide:x')" />
        </SButton>
      </template>
      <ul v-if="logTarget?.rows?.length" class="marketplace-logs" tabindex="0" aria-label="插件运行日志">
        <li v-for="row in logTarget.rows" :key="row.id">
          <time :datetime="row.timestamp">{{ new Date(row.timestamp).toLocaleString('zh-CN') }}</time>
          <STag size="md" variant="soft" :color="row.level === 'error' ? 'destructive' : row.level === 'warning' ? 'warning' : 'secondary'">{{ row.level === 'error' ? '错误' : row.level === 'warning' ? '警告' : '信息' }}</STag>
          <div><span>{{ pluginMessage(row.message) }}</span>
            <details v-if="row.code || row.message !== pluginMessage(row.message)"><summary>查看技术详情</summary>
              <code>{{ row.code }} {{ row.message }}</code>
            </details>
          </div>
        </li>
      </ul>
      <SEmpty v-else description="暂无运行日志。" />
    </SDialog>
  </section>
</template>
