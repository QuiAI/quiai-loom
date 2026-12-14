<script setup lang="ts">
import { shallowRef, watch } from 'vue';
import { SButton } from '@vean/ui';
import { PLUGIN_SECRET_MASK } from '@shadow/protocol';
import { ActiveWalError, pluginData } from '../../services/pluginData';

const props = defineProps<{ root: string; dsn: string; timeout: number; enabled: boolean; busy: boolean; dirty: boolean }>();
const testing = shallowRef(false);
const message = shallowRef('');
let revision = 0;
watch(() => [props.dsn, props.timeout, props.enabled, props.root, props.dirty], () => {
  revision++;
  message.value = '';
});

async function testConnection() {
  const current = revision;
  const dsn = props.dsn === PLUGIN_SECRET_MASK ? '' : props.dsn.trim();
  const timeout = props.timeout;
  if (!Number.isInteger(timeout) || timeout < 1 || timeout > 120000) {
    message.value = '探查超时应为 1 至 120000 毫秒。';
    return;
  }
  testing.value = true;
  message.value = '';
  try {
    const result = await pluginData<{ tables: unknown[] }>(props.root, 'dbhub', { action: 'test', dsn, timeout }, timeout + 4000);
    if (current === revision) message.value = '连接成功，读取到 ' + result.tables.length + ' 张表。' + (props.dirty ? '保存配置后生效。' : '');
  } catch (error) {
    if (current === revision) message.value = error instanceof ActiveWalError ? error.message : '连接失败，请检查连接串、只读权限和运行组件。';
  } finally {
    testing.value = false;
  }
}
</script>

<template>
  <div class="marketplace-row">
    <SButton type="button" variant="outline" size="sm"
      :disabled="busy || testing || !enabled || !dsn.trim()" @click="testConnection">
      {{ testing ? '测试中…' : '测试连接' }}
    </SButton>
    <small role="status">{{ !enabled ? '启用 DBHub 后可测试连接。' : message || '只读测试，不会覆盖已保存的连接。' }}</small>
  </div>
</template>
