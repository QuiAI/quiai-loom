<script setup lang="ts">
import { ref } from 'vue';
import { SButton, SIcon, SPopover } from '@vean/ui';
import type { TabArrangement } from '../composables/usePluginMarketplace';
import SidebarItem from './SidebarItem.vue';
import { navigationIcon } from './navigationIcons';

interface Tab { id: string; label: string; notice?: string }
const props = defineProps<{ tabs: Tab[]; active: string; pins: string[] }>();
const emit = defineEmits<{ navigate: [id: string]; arrange: [id: string, action: TabArrangement] }>();
const menu = ref('');

function actions(id: string) {
  const pinned = props.pins.includes(id);
  const group = props.tabs.filter(tab => props.pins.includes(tab.id) === pinned);
  const index = group.findIndex(tab => tab.id === id);
  return [
    { value: 'pin', label: pinned ? '取消固定' : '固定到最前', disabled: false },
    { value: 'up', label: '上移', disabled: index === 0 },
    { value: 'down', label: '下移', disabled: index === group.length - 1 },
  ] as const;
}
</script>

<template>
  <div class="dynamic-tabs">
    <div v-for="tab in tabs" :key="tab.id" class="loom-nav-tool" :class="{ 'menu-open': menu === tab.id }">
      <SidebarItem :item="tab" :active="active" :pinned="pins.includes(tab.id)" @navigate="id => emit('navigate', id)"
        @contextmenu.prevent="menu = tab.id" @keydown.shift.f10.prevent="menu = tab.id" />
      <SPopover placement="right-start" :open="menu === tab.id" @update:open="open => { if (open) menu = tab.id; else if (menu === tab.id) menu = '' }">
        <template #trigger>
          <SButton variant="ghost" class="loom-arrange" size="xs" :aria-label="tab.label + '的导航选项'" title="固定或调整顺序">
            <SIcon :icon="navigationIcon('more')" aria-hidden="true" />
          </SButton>
        </template>
        <div class="loom-order-menu">
          <SButton v-for="action in actions(tab.id)" :key="action.value" :disabled="action.disabled" size="sm" variant="ghost"
            @click="emit('arrange', tab.id, action.value); menu = ''">{{ action.label }}</SButton>
        </div>
      </SPopover>
    </div>
  </div>
</template>

<style scoped>
.loom-order-menu { display: grid; min-inline-size: 7rem; gap: 2px; }
.loom-order-menu button { justify-content: flex-start; font-size: 13px; }
</style>
