<script setup lang="ts">
import { computed, shallowRef } from 'vue';
import { globalPluginMode } from '@shadow/protocol';
import { SButton, SEmpty, SIcon, SSelect } from '@vean/ui';
import PluginMarketplaceCard from './PluginMarketplaceCard.vue';
import RolePresetBar from './RolePresetBar.vue';
import { pluginIcon } from './pluginIcons';
import type { PluginDetailView } from './pluginHealth';
import { categories, metaFor, mountLabels, type RolePreset } from '../../modules/pluginCatalogMeta';
import { lanhuStorageError, marketState, matchMarketPlugin, type MarketFilter } from '../../modules/pluginMarketplace';
import type { MarketplaceSnapshot, PluginEntry } from '../../services/pluginMarketplaceApi';

const props = defineProps<{ snapshot: MarketplaceSnapshot; stack: string[]; busy: boolean; current: boolean; projectLabel?: string }>();
const emit = defineEmits<{
  apply: [preset: RolePreset, append: boolean];
  toggle: [id: string, enabled: boolean];
  open: [id: string, view: PluginDetailView];
  recover: [id: string];
  workspace: [page: string];
}>();
const query = defineModel<string>('query', { required: true });
const category = shallowRef('all');
const filter = shallowRef<MarketFilter>('all');
const dismissed = shallowRef(false);
const filterOptions = computed(() => [
  { value: 'all', label: '全部状态' },
  { value: 'enabled', label: '已启用' },
  { value: 'disabled', label: '已停用' },
  { value: 'attention', label: `需处理 (${props.snapshot.plugins.filter(plugin => marketState(plugin).attention).length})` },
  ...(!props.snapshot.global ? [{ value: 'recommended' as const, label: '项目推荐' }] : []),
] satisfies { value: MarketFilter; label: string }[]);
const matches = computed(() => props.snapshot.plugins.filter(plugin => matchMarketPlugin(plugin, query.value, filter.value)));
const filters = computed(() => [
  { id: 'all', label: '全部', count: matches.value.length },
  ...Object.entries(categories).map(([id, label]) => ({ id, label, count: matches.value.filter(p => p.category === id).length })),
]);
const filtered = computed(() => {
  const list = matches.value.filter(plugin => category.value === 'all' || plugin.category === category.value);
  if (!props.snapshot.global) return list;
  return [...list.filter(plugin => globalPluginMode(plugin.id) === 'tool'), ...list.filter(plugin => globalPluginMode(plugin.id) === 'project')];
});
const groups = computed(() => Object.entries(mountLabels).map(([key, label]) => ({
  label, items: filtered.value.filter(plugin => (metaFor(plugin.id)?.surface ?? 'detail-only') === key),
})).filter(group => group.items.length));
const recommendations = computed(() => filtered.value.filter(plugin => plugin.recommended && !plugin.enabled && !lanhuStorageError(plugin)));

function openWorkspace(plugin: PluginEntry) {
  const page = metaFor(plugin.id)?.page;
  if (page && plugin.enabled) emit('workspace', page);
}

function resetFilters() {
  query.value = '';
  category.value = 'all';
  filter.value = 'all';
}
</script>

<template>
  <RolePresetBar :stack="stack" v-if="!snapshot.global" :plugins="snapshot.plugins" :busy="busy" @apply="(preset, append) => emit('apply', preset, append)" />
  <div class="marketplace-toolbar">
    <div class="marketplace-categories" role="group" aria-label="插件分类">
      <SButton v-for="item in filters" :key="item.id" color="secondary" variant="ghost" size="sm"
        :aria-pressed="category === item.id" @click="category = item.id">{{ item.label }} ({{ item.count }})</SButton>
    </div>
    <SSelect v-model="filter" :show-trigger-icon="false" class="marketplace-filter" size="sm" :items="filterOptions"
      :trigger-props="{ 'aria-label': '筛选插件状态' }" />
  </div>
  <aside v-if="snapshot.stack.length && recommendations.length && !dismissed && !query.trim() && filter === 'all'"
    class="marketplace-recommendation" aria-label="项目推荐">
    <SIcon :icon="pluginIcon('lucide:sparkles')" aria-hidden="true" />
    <span :title="snapshot.stack.join(' · ')">根据项目内容推荐</span>
    <ul class="marketplace-quick-list">
      <li v-for="plugin in recommendations" :key="plugin.id">
        <SButton variant="ghost" color="secondary" size="sm" :disabled="busy" :title="plugin.recommendation"
          :aria-label="`快速启用 ${plugin.name}`" @click="emit('toggle', plugin.id, true)">
          <SIcon :icon="pluginIcon('lucide:plus')" aria-hidden="true" />{{ plugin.name }}
        </SButton>
      </li>
    </ul>
    <SButton variant="ghost" color="secondary" size="sm" aria-label="关闭推荐" @click="dismissed = true">
      <SIcon :icon="pluginIcon('lucide:x')" aria-hidden="true" />
    </SButton>
  </aside>
  <template v-if="filtered.length">
    <section v-for="group in groups" :key="group.label" class="plugin-tier">
      <h2>{{ group.label }} · {{ group.items.length }}</h2>
      <div class="marketplace-grid">
        <PluginMarketplaceCard v-for="plugin in group.items" :key="plugin.id" :plugin="plugin" :busy="busy"
          :current="current || (!!projectLabel && globalPluginMode(plugin.id) === 'project')"
          :project-label="globalPluginMode(plugin.id) === 'project' ? projectLabel : undefined"
          @toggle="enabled => emit('toggle', plugin.id, enabled)" @open="view => emit('open', plugin.id, view)"
          @recover="emit('recover', plugin.id)" @workspace="openWorkspace(plugin)" />
      </div>
    </section>
  </template>
  <div v-else class="marketplace-empty">
    <SEmpty :description="snapshot.plugins.length ? '当前条件下没有匹配的插件。' : '当前没有可用插件。'" />
    <SButton v-if="snapshot.plugins.length" variant="outline" size="sm" @click="resetFilters">重置筛选</SButton>
  </div>
</template>
