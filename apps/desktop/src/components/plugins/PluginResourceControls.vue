<script setup lang="ts">
import { computed } from 'vue';
import { SButton } from '@vean/ui';
import type { PluginEntry } from '../../services/pluginMarketplaceApi';
import { plainText } from '../../modules/desktopFeedback';
import { formatBytes } from '../../modules/pluginMarketplace';
import {
  cancelResource, manageResource, resourceNotes, resourceReadError, resources, resourceTask, runtimeChecks,
} from '../../services/pluginResources';

const props = defineProps<{ plugin: PluginEntry; busy: boolean; compact?: boolean }>();
const id = computed(() => props.plugin.id);
const item = computed(() => resources.value.find(entry => entry.id === id.value));
const task = computed(() => resourceTask.value?.id === id.value ? resourceTask.value : undefined);
const note = computed(() => resourceNotes[id.value]);
const detected = computed(() => props.plugin.doctor.some(check =>
  runtimeChecks[id.value]?.includes(check.id) && check.status === 'pass'));
const show = computed(() => {
  if (!Object.hasOwn(runtimeChecks, id.value)) return false;
  if (!props.compact) return !!(item.value || resourceReadError.value);
  if (task.value || note.value?.error) return true;
  if (props.plugin.enabled && item.value?.version) return true;
  return props.plugin.enabled && !!item.value?.available &&
    (item.value.update || (!item.value.version && !detected.value && props.plugin.doctorStatus !== 'pass'));
});
</script>

<template>
  <section v-if="show" :class="compact ? 'resource-compact' : 'marketplace-detail-section'" aria-label="运行组件">
    <template v-if="!compact">
      <div class="marketplace-section-heading">
        <h2>运行组件</h2>
        <SButton size="sm" variant="outline" color="secondary" :disabled="!!resourceTask"
          @click="manageResource('check', id)">检查更新</SButton>
      </div>
      <p v-if="resourceReadError" role="alert">{{ plainText(resourceReadError) }}</p>
      <p v-else-if="!item?.available">当前平台（{{ item?.target }}）暂无可下载的组件。</p>
      <p v-else>
        <strong v-if="item.version">本机已安装 {{ item.version }}。 </strong>
        <strong v-else-if="detected">已检测到可用工具，无需重复下载。 </strong>
        <span v-else>可用版本 {{ item.available }}。 </span>
        从 GitHub 下载，所有工作区共用。优先使用已有的兼容工具。
      </p>
    </template>
    <div class="resource-actions" aria-live="polite">
      <template v-if="task">
        <span>{{ task.text }}</span>
        <SButton v-if="task.action === 'install'" size="sm" variant="ghost" color="secondary"
          @click="cancelResource(id)">取消下载</SButton>
      </template>
      <template v-else>
        <span v-if="compact && item?.version && !item.update" class="resource-version">已安装组件 {{ item.version }}</span>
        <SButton v-if="item?.available && (!item.version || item.update)" size="sm" variant="outline"
          :title="'从 GitHub 下载 ' + item.available + '，本机所有工作区共用'" :disabled="busy || !!resourceTask"
          @click="manageResource('install', id)">
          {{ item.update ? '更新至 ' + item.available : '下载组件' }} · {{ formatBytes(item.bytes ?? 0) }}
        </SButton>
        <SButton v-if="!compact && item?.previous" size="sm" variant="outline" color="secondary"
          :disabled="busy || !!resourceTask" @click="manageResource('rollback', id)">回退到 {{ item.previous }}</SButton>
        <span v-if="note" :class="{ 'resource-error': note.error }">{{ plainText(note.text) }}</span>
      </template>
    </div>
  </section>
</template>

<style scoped>
.resource-compact { margin: 4px 0; }
.resource-actions { display: flex; gap: 8px; flex-wrap: wrap; align-items: center; font-size: 12px; overflow-wrap: anywhere; }
.resource-actions:empty { display: none; }
.resource-version { color: var(--loom-muted); }
.resource-error { color: var(--market-error); }
</style>
