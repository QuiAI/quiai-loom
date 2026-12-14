<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { SButton, SSelect } from '@vean/ui';
import { sentryConfig, sentryProjects } from '../../services/pluginData';

const props = defineProps<{ root: string }>();
defineEmits<{ configure: [] }>();
const projects = ref<string[]>([]);
const bound = ref('');
const busy = ref(false);
const error = ref('');
const options = computed(() => [
  { value: '*', label: '未绑定' },
  ...projects.value.map(value => ({ value, label: value })),
]);
async function load() {
  busy.value = true;
  error.value = '';
  try {
    projects.value = sentryProjects((await sentryConfig('')).projectSlug ?? '');
    if (projects.value.length) bound.value = (await sentryConfig(props.root)).boundProject ?? '';
  } catch {
    error.value = '读取失败，请重试。';
  } finally { busy.value = false; }
}
async function change(value: string) {
  busy.value = true;
  error.value = '';
  try {
    bound.value = (await sentryConfig(props.root, value === '*' ? '' : value)).boundProject ?? '';
  } catch {
    error.value = '绑定未保存，请重新加载项目列表。';
  } finally { busy.value = false; }
}
onMounted(load);
</script>

<template>
  <div class="inline-group binding">
    <small>Sentry 项目</small>
    <SSelect v-if="projects.length" size="sm" :items="options" :disabled="busy || !!error"
      :model-value="projects.includes(bound) ? bound : '*'" :trigger-props="{ 'aria-label': '绑定 Sentry 项目 · ' + root }"
      @update:model-value="value => change(String(value))" />
    <small v-if="bound && !projects.includes(bound)">原绑定 {{ bound }} 已不在全局列表中</small>
    <template v-if="error"><small>{{ error }}</small><SButton size="sm" variant="ghost" @click="load">重试</SButton></template>
    <SButton v-else-if="!busy && !projects.length" size="sm" variant="ghost" @click="$emit('configure')">配置全局连接</SButton>
  </div>
</template>

<style scoped>
.binding { margin-top: 8px; flex-wrap: wrap; }
.binding > :nth-child(2) { max-width: 220px; }
</style>
