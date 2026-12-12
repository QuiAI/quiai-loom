<script setup lang="ts">
import { SButton, SIcon } from '@vean/ui';
import { navigationIcon } from './navigationIcons';

defineProps<{
  item: { id: string; label: string; count?: number; notice?: string };
  active: string;
  pinned?: boolean;
}>();
const emit = defineEmits<{ navigate: [id: string] }>();
</script>

<template>
  <SButton variant="ghost" class="loom-nav-item" :aria-current="active === item.id ? 'page' : undefined"
    :aria-label="item.label" :aria-description="item.notice || (item.count ? item.count + ' 项未完成' : undefined)"
    :title="item.notice ? item.label + ' · ' + item.notice : item.label"
    @click="emit('navigate', item.id)">
    <SIcon :icon="navigationIcon(item.id)" aria-hidden="true" />
    <span class="loom-nav-text">{{ item.label }}</span>
    <SIcon v-if="pinned" class="loom-nav-pin" :icon="navigationIcon('pin')" aria-label="已固定" />
    <span v-if="item.count" class="loom-nav-count">{{ item.count }}</span>
    <span v-if="item.notice" class="loom-nav-notice" :aria-label="item.notice" />
  </SButton>
</template>
