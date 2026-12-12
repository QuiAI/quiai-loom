<script setup lang="ts">
import PluginResourceControls from './PluginResourceControls.vue';
import { metaFor } from '../../modules/pluginCatalogMeta';
import { computed } from 'vue';
import { SButton, SCard, SIcon, SSwitch, STag } from '@vean/ui';
import { pluginIcon } from './pluginIcons';
import { pluginPurpose, marketProblem, type PluginDetailView } from './pluginHealth';
import type { PluginEntry } from '../../services/pluginMarketplaceApi';
import { catalogIcon, lanhuLocalOnly, lanhuStorageError, marketState, requiresPluginWorkspace } from '../../modules/pluginMarketplace';

const props = defineProps<{ plugin: PluginEntry; busy: boolean; current: boolean; projectLabel?: string }>();
const emit = defineEmits<{
  toggle: [enabled: boolean];
  open: [view: PluginDetailView];
  workspace: [];
  recover: [];
}>();
const requiresWorkspace = computed(() => requiresPluginWorkspace(props.plugin));
const state = computed(() => marketState(props.plugin));
const storageError = computed(() => lanhuStorageError(props.plugin));
const isolated = computed(() => props.plugin.enabled && props.plugin.status === 'circuit_open');
const diagnosis = computed(() => marketProblem(props.plugin));
</script>

<template>
  <SCard :scrollable="false" class="marketplace-card" :data-surface="plugin.uiSurface">
    <div class="marketplace-card-heading">
      <span class="marketplace-icon" :data-enabled="plugin.enabled">
        <SIcon :icon="pluginIcon(catalogIcon(plugin))" aria-hidden="true" />
      </span>
      <h3 :title="plugin.id">{{ plugin.name }}</h3>
      <span class="marketplace-status" :data-tone="state.color" :title="diagnosis">{{ state.label }}</span>
      <SSwitch v-if="!requiresWorkspace" size="sm" :model-value="plugin.enabled" :disabled="busy" :aria-label="`启用 ${plugin.name}`"
        @update:model-value="value => emit('toggle', Boolean(value))" />
    </div>
    <p class="marketplace-description">{{ pluginPurpose(plugin) }}</p>
    <p v-if="diagnosis" class="marketplace-diagnosis">
      <SIcon :icon="pluginIcon('lucide:circle-alert')" aria-hidden="true" />{{ diagnosis }}
    </p>
    <PluginResourceControls compact :plugin="plugin" :busy="busy" />
    <footer class="marketplace-card-footer">
      <small v-if="requiresWorkspace">{{ projectLabel ? (busy ? '正在读取工作区状态…' : '工作区状态不可用，请刷新插件') : '在上方选择工作区后管理' }}</small>
      <STag v-else-if="projectLabel" size="sm" color="primary" variant="soft" class="marketplace-project-tag" :title="projectLabel">
        <span>工作区 · {{ projectLabel }}</span>
      </STag>
      <small v-else-if="plugin.toggleScope === 'inherited'">跟随全局开关</small>
      <small v-else-if="plugin.toggleScope === 'override'">已单独设置</small>
      <small v-else-if="plugin.toggleScope === 'project'">仅限工作区</small>
      <div v-if="!requiresWorkspace" class="marketplace-actions">
        <SButton size="sm" variant="ghost" color="secondary" :disabled="busy"
          @click="emit('open', 'details')">插件详情</SButton>
        <SButton v-if="isolated && !storageError" size="sm" variant="outline" color="secondary"
          title="重新允许插件调用，不会自动重试之前的操作" :disabled="busy" @click="emit('recover')">一键恢复</SButton>
        <SButton v-if="diagnosis && !isolated && !storageError && !plugin.conflictNotice" size="sm" :disabled="busy"
          @click="emit('open', 'doctor')">重新检查</SButton>
        <SButton v-if="current && metaFor(plugin.id)?.page && plugin.enabled && (!state.attention || (!isolated && ['dbhub','sentry-observability'].includes(plugin.id)))"
          size="sm" color="primary" :disabled="busy" @click="emit('workspace')">{{ lanhuLocalOnly(plugin) ? '查看本地原型' : '进入管理页' }}</SButton>
      </div>
    </footer>
  </SCard>
</template>

<style scoped>
.marketplace-project-tag { max-inline-size: 100%; min-inline-size: 0; }
.marketplace-project-tag span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
</style>
