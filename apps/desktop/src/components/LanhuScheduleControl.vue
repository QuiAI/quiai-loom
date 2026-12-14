<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { SButton, SInput, SPopover, SSegment, SSwitch } from '@vean/ui';
import { LANHU_MIN_MINUTES, type LanhuSchedule, type LanhuScheduleInput } from '@shadow/protocol';

const props = defineProps<{
  schedule?: LanhuSchedule;
  save: (value: LanhuScheduleInput) => Promise<void>;
  blocked: boolean;
}>();
const open = ref(false);
const saving = ref(false);
const enabled = ref(false);
const minutes = ref('10');
const error = ref('');
const presets = [
  { label: '10 分钟', value: '10' }, { label: '30 分钟', value: '30' },
  { label: '1 小时', value: '60' }, { label: '4 小时', value: '240' },
];
const label = computed(() => {
  if (!props.schedule?.enabled) return '定时拉取：关';
  const value = props.schedule.minutes;
  return '每 ' + (presets.find(item => item.value === String(value))?.label ?? value + ' 分钟');
});
const valid = computed(() => /^\d+$/.test(minutes.value) && Number.isSafeInteger(Number(minutes.value))
  && Number(minutes.value) >= LANHU_MIN_MINUTES && Number(minutes.value) <= Math.floor(8e15 / 60000));
watch(open, showing => {
  if (!showing) return;
  enabled.value = !!props.schedule?.enabled;
  minutes.value = String(props.schedule?.minutes ?? LANHU_MIN_MINUTES);
  error.value = '';
});
async function submit() {
  if (saving.value || (enabled.value && (!valid.value || props.blocked))) return;
  saving.value = true;
  error.value = '';
  try {
    await props.save({ enabled: enabled.value, minutes: enabled.value ? Number(minutes.value) : props.schedule?.minutes ?? LANHU_MIN_MINUTES });
    open.value = false;
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : '计划未保存，请检查本地服务。';
  } finally { saving.value = false; }
}
</script>

<template>
  <SPopover v-model:open="open" placement="bottom-end">
    <template #trigger>
      <SButton size="sm" variant="outline" :aria-label="schedule?.enabled ? '定时拉取：' + label : label">{{ label }}</SButton>
    </template>
    <form class="schedule" aria-label="定时拉取设置" @submit.prevent="submit">
      <div class="schedule-row">
        <strong>定时拉取</strong>
        <SSwitch v-model="enabled" :disabled="saving" :control-props="{ 'aria-label': '开启定时拉取' }" />
      </div>
      <small class="muted">自动同步目录，优先刷新已勾选页面。未勾选时仅刷新已同步页面。</small>
      <template v-if="enabled">
        <SSegment v-model="minutes" :items="presets" :disabled="saving" size="sm" />
        <label class="schedule-row">自定义分钟
          <SInput v-model="minutes" size="sm" type="number" :disabled="saving"
            :control-props="{ 'aria-label': '自定义分钟', min: LANHU_MIN_MINUTES, step: 1 }" />
        </label>
        <small v-if="!valid" role="alert">最低 10 分钟，请输入有效的整数分钟。</small>
        <small v-else-if="blocked" role="alert">请先恢复蓝湖插件，或关闭定时拉取。</small>
      </template>
      <small v-if="error" role="alert">{{ error }}</small>
      <div class="inline-group">
        <SButton size="sm" type="submit" :disabled="saving || (enabled && (!valid || blocked))">保存计划</SButton>
        <SButton size="sm" type="button" variant="ghost" :disabled="saving" @click="open = false">取消</SButton>
      </div>
    </form>
  </SPopover>
</template>

<style scoped>
.schedule { display: grid; gap: 12px; width: min(320px, 75vw); padding: 4px; }
.schedule-row { display: flex; align-items: center; justify-content: space-between; gap: 12px; white-space: nowrap; }
.schedule small { line-height: 1.6; white-space: normal; }
.schedule [role=alert] { color: var(--loom-warning); }
</style>
