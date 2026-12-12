<script setup lang="ts">
import { onMounted, shallowRef } from 'vue';
import { SAlert, SButton, SCard, SIcon, SSwitch, useTheme } from '@vean/ui';
import { dbGetStats, type DbStats } from '../composables/useShadowBridge';
import { formatBytes } from '../modules/pluginMarketplace';
import { pluginIcon } from './plugins/pluginIcons';

defineProps<{
  projectRoot: string;
  version: string;
  notificationsEnabled: boolean;
  shortcutsEnabled: boolean;
  native: boolean;
  cacheBytes?: number;
}>();
const emit = defineEmits<{
  theme: [];
  presets: [];
  onboard: [];
  notifications: [];
  shortcuts: [enabled: boolean];
  workspaces: [];
  update: [];
  copy: [value: string, label: string];
}>();

const { mode, setMode } = useTheme('DesktopSettings');
const themes = [
  { id: 'light', label: 'Geist Light', icon: 'lucide:sun' },
  { id: 'dark', label: 'Geist Dark', icon: 'lucide:moon' },
  { id: 'auto', label: '跟随系统', icon: 'lucide:panels-top-left' },
] as const;
const shortcut = /Macintosh/i.test(navigator.userAgent) ? '⌘ K' : 'Ctrl+K';
const stats = shallowRef<DbStats | null>(null);
const statsError = shallowRef('');

onMounted(async () => {
  try { stats.value = await dbGetStats(); }
  catch (error) { statsError.value = String(error); }
});
</script>

<template>
  <div class="loom-settings">
    <header class="loom-settings-heading">
      <h1>通用设置</h1>
      <div class="loom-settings-actions">
        <small>Quiteer Loom {{ version }}</small>
        <SButton variant="outline" size="sm" :disabled="!native" @click="emit('update')">
          <SIcon :icon="pluginIcon('lucide:refresh-cw')" aria-hidden="true" />
          检查更新
        </SButton>
        <small v-if="!native">请在桌面应用中检查更新</small>
      </div>
    </header>

    <SCard :scrollable="false" class="loom-settings-group">
      <div class="loom-settings-item loom-settings-appearance">
        <strong>外观与主色</strong>
        <div class="loom-settings-themes" role="group" aria-label="外观主题">
          <SButton v-for="item in themes" :key="item.id" variant="ghost" size="sm"
            :aria-pressed="mode === item.id" @click="setMode(item.id)">
            <SIcon :icon="pluginIcon(item.icon)" aria-hidden="true" />
            {{ item.label }}
          </SButton>
          <SButton variant="outline" size="sm" @click="emit('theme')">调整主色</SButton>
        </div>
      </div>
      <div class="loom-settings-item">
        <div class="loom-settings-label">
          <strong>系统通知</strong>
          <small>诊断或工作区操作完成时发送桌面通知</small>
        </div>
        <SSwitch :model-value="notificationsEnabled" :control-props="{ 'aria-label': '系统通知' }"
          @update:model-value="emit('notifications')" />
      </div>
      <div class="loom-settings-item">
        <div class="loom-settings-label">
          <strong>命令面板快捷键 <kbd>{{ shortcut }}</kbd></strong>
          <small>在工作台任意页面打开命令面板</small>
        </div>
        <SSwitch :model-value="shortcutsEnabled" :control-props="{ 'aria-label': '全局命令快捷键' }"
          @update:model-value="emit('shortcuts', $event)" />
      </div>
    </SCard>

    <section>
      <h2>当前项目与岗位预设</h2>
      <SCard :scrollable="false" class="loom-settings-group">
        <div class="loom-settings-item loom-settings-project">
          <div class="loom-settings-label">
            <strong>当前范围</strong>
            <code v-if="projectRoot">{{ projectRoot }}</code>
            <small v-else>全局</small>
          </div>
          <SButton size="sm" variant="outline" @click="emit('workspaces')">管理工作区</SButton>
        </div>
        <div v-if="projectRoot" class="loom-settings-item loom-settings-presets">
          <div class="loom-settings-label">
            <strong>岗位预设</strong>
            <small>在插件市场按岗位选择插件组合</small>
          </div>
          <div class="loom-settings-actions">
            <SButton variant="ghost" size="sm" @click="emit('onboard')">重新引导</SButton>
            <SButton variant="outline" size="sm" @click="emit('presets')">切换岗位预设</SButton>
          </div>
        </div>
      </SCard>
    </section>

    <details>
      <summary>高级与排查</summary>
      <div class="loom-settings-heading">
        <h2>本机存储</h2>
        <small v-if="cacheBytes !== undefined">插件缓存 {{ formatBytes(cacheBytes) }}</small>
      </div>
      <SCard :scrollable="false" class="loom-settings-group">
        <details><summary>高级与技术详情</summary>
        <dl class="loom-settings-paths">
          <dt>默认缓存目录</dt>
          <dd><code>~/.cache/shadow-toolchain</code></dd>
          <dt>默认配置目录</dt>
          <dd><code>~/.config/quiteer-loom</code></dd>
          <template v-if="stats">
            <dt>状态数据库 <small>{{ formatBytes(stats.sizeBytes) }}</small></dt>
            <dd>
              <code>{{ stats.path }}</code>
              <SButton variant="outline" size="sm" @click="emit('copy', stats.path, '数据库路径')">复制路径</SButton>
            </dd>
          </template>
        </dl>
        </details>
        <SAlert v-if="statsError" title="无法读取数据库信息" :description="statsError" color="warning" role="alert" />
      </SCard>
    </details>
  </div>
</template>
