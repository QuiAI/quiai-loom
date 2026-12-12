<script setup lang="ts">
import { computed, onDeactivated } from 'vue';
import PresetConfirmation from './PresetConfirmation.vue';
import { usePresetChoice } from '../../composables/usePresetChoice';
import { SButton, STag } from '@vean/ui';
import { recommendedRole, registeredPresetIds, ROLE_PRESETS, type RolePreset } from '../../modules/pluginCatalogMeta';
import type { PluginEntry } from '../../services/pluginMarketplaceApi';
const props = defineProps<{ stack: string[]; plugins: PluginEntry[]; busy: boolean }>();
const emit = defineEmits<{ apply: [preset: RolePreset, append: boolean] }>();
const { pending, closing, choose, confirm, cancel } = usePresetChoice(
  () => props.plugins, (preset, append) => emit('apply', preset, append),
);
onDeactivated(cancel);
const enabled = computed(() => props.plugins.filter(p => p.enabled).map(p => p.id));
const matched = computed(() => ROLE_PRESETS.find(preset => {
  const targets = registeredPresetIds(preset, props.plugins);
  return targets.length > 0 && enabled.value.length === targets.length && targets.every(id => enabled.value.includes(id));
}));
const recommendation = computed(() => recommendedRole(props.stack));
const choices = computed(() => ROLE_PRESETS.map(preset => ({
  preset,
  includes: props.plugins.filter(p => preset.plugins.includes(p.id)).map(p => p.name).join('、'),
})));
</script>
<template>
  <section aria-label="岗位快捷预设" class="marketplace-presets" @keydown.esc.prevent.stop="cancel">
    <div class="marketplace-preset-list">
      <strong>岗位预设</strong>
      <SButton v-for="{ preset, includes } in choices" :key="preset.id" size="sm" variant="ghost" color="secondary"
        :aria-pressed="preset.id === matched?.id" :data-pending="pending?.id === preset.id"
        :title="includes || '当前项目未注册此组合的插件'" :disabled="busy || !includes" @click="choose(preset)">
        {{ preset.label }} <STag v-if="recommendation?.id === preset.id" size="sm" color="primary" variant="soft">推荐</STag>
      </SButton>
      <small v-if="!matched">自定义组合</small>
    </div>
    <div v-if="pending" class="marketplace-preset-preview">
      <strong>应用「{{ pending.label }}」</strong>
      <PresetConfirmation :closing="closing" :busy="busy" @confirm="confirm" @cancel="cancel" />
    </div>
  </section>
</template>
