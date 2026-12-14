<script setup lang="ts">
import { computed, ref } from 'vue';
import { SButton, SIcon } from '@vean/ui';
import { openWorkspaceSourceLink } from '../../composables/useShadowBridge';
import { pluginIcon } from './pluginIcons';

const props = defineProps<{ plugin: string; field: string }>();
// Only fixed destinations. Never pass configuration values or credentials to the browser.
const destinations = new Map([
  ['context7/CONTEXT7_API_KEY', 'https://context7.com/dashboard'],
  ['sentry-observability/authToken', 'https://sentry.io/settings/account/api/auth-tokens/'],
  ['quiteer-plugin-feishu-tables/FEISHU_APP_ID', 'https://open.feishu.cn/app'],
  ['quiteer-plugin-feishu-tables/FEISHU_APP_SECRET', 'https://open.feishu.cn/app'],
  ['quiteer-plugin-feishu-tables/FEISHU_USER_TOKEN', 'https://open.feishu.cn/api-explorer/'],
  ['lanhu-design/cookie', 'https://lanhuapp.com/'],
  ['lanhu-design/token', 'https://lanhuapp.com/'],
]);
const url = computed(() => destinations.get(props.plugin + '/' + props.field));
const failed = ref(false);
async function open() {
  if (!url.value) return;
  failed.value = false;
  try { await openWorkspaceSourceLink(url.value); }
  catch { failed.value = true; }
}
</script>

<template>
  <span v-if="url">
    <SButton type="button" variant="ghost" size="sm" :title="url" @click="open">
      {{ plugin === 'lanhu-design' ? '打开控制台' : '去获取' }}
      <SIcon :icon="pluginIcon('lucide:external-link')" aria-hidden="true" />
    </SButton>
    <small v-if="failed" role="alert">请在浏览器中打开 {{ url }}</small>
  </span>
</template>
