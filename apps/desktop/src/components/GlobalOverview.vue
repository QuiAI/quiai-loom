<script setup lang="ts">
import { computed } from 'vue';
import { SAlert, SButton, SCard, SCheckbox, SEmpty, SIcon } from '@vean/ui';
import { scopedTodoKey } from './todoScope';
import type { ScopedTodo } from './WorkspaceTodoList.vue';
import type { PluginEntry } from '../services/pluginMarketplaceApi';
import { metaFor } from '../modules/pluginCatalogMeta';
import { marketState } from '../modules/pluginMarketplace';
import { navigationIcon } from './navigationIcons';
import { pluginIcon } from './plugins/pluginIcons';

const props = defineProps<{
  todos: ScopedTodo[];
  todoError: string;
  plugins: PluginEntry[];
  pluginError: string;
  loading: boolean;
}>();
const emit = defineEmits<{
  navigate: [tab: string];
  detail: [id: string];
  addTodo: [];
  toggleTodo: [todo: ScopedTodo];
  retryTodos: [];
  retryPlugins: [];
}>();
const pending = computed(() => props.todos.filter(item => item.status !== 'done'));
const shortcuts = [
  { id: 'library', name: '资料库', hint: '登记和查找链接' },
  { id: 'skills-hub', name: '技能库', hint: '查看本机安装' },
  { id: 'plugins-hub', name: '插件市场', hint: '管理工具与服务' },
];
function openTool(plugin: PluginEntry) {
  const page = metaFor(plugin.id)?.page;
  if (page && !marketState(plugin).attention) emit('navigate', page);
  else emit('detail', plugin.id);
}
</script>

<template>
  <section class="page-content home">
    <header class="loom-workspace-heading">
      <h1>工作台</h1>
      <SButton size="sm" color="primary" @click="emit('addTodo')">
        <SIcon :icon="pluginIcon('lucide:plus')" />新建待办
      </SButton>
    </header>
    <div class="shortcuts">
      <SButton v-for="item in shortcuts" :key="item.id" class="shortcut" variant="outline" color="secondary"
        @click="emit('navigate', item.id)">
        <SIcon :icon="navigationIcon(item.id)" aria-hidden="true" />
        <span>{{ item.name }}<small>{{ item.hint }}</small></span>
      </SButton>
    </div>
    <div class="columns">
      <SCard :scrollable="false" :header-props="{ class: 'panel-heading' }">
        <template #header>
          <h2 class="panel-title">待办队列</h2>
          <SButton size="sm" variant="ghost" @click="emit('navigate', 'todos')">查看全部</SButton>
        </template>
        <SAlert v-if="todoError" color="warning" :description="todoError">
          <SButton size="sm" variant="outline" @click="emit('retryTodos')">重新读取</SButton>
        </SAlert>
        <ul v-if="pending.length">
          <li v-for="item in pending.slice(0, 8)" :key="scopedTodoKey(item)">
            <SCheckbox :model-value="false" @update:model-value="emit('toggleTodo', item)">
              {{ item.title }}
            </SCheckbox>
            <small :title="item.projectRoot">{{ item.workspace }}</small>
          </li>
        </ul>
        <SEmpty v-else-if="!todoError" size="sm" description="暂无未完成的待办" />
      </SCard>
      <SCard :scrollable="false" :header-props="{ class: 'panel-heading' }">
        <template #header>
          <h2 class="panel-title">已启用的工具</h2>
          <SButton size="sm" variant="ghost" @click="emit('navigate', 'plugins-hub')">管理插件</SButton>
        </template>
        <SAlert v-if="pluginError" color="warning" :description="pluginError">
          <SButton size="sm" variant="outline" @click="emit('retryPlugins')">重新读取</SButton>
        </SAlert>
        <div v-if="plugins.length" class="tools">
          <SButton v-for="plugin in plugins" :key="plugin.id" variant="ghost" size="sm" @click="openTool(plugin)">
            <SIcon :icon="navigationIcon(metaFor(plugin.id)?.page || 'plugins-hub')" aria-hidden="true" />
            {{ metaFor(plugin.id)?.label ?? plugin.name }}
            <small>{{ marketState(plugin).label }}</small>
          </SButton>
        </div>
        <SEmpty v-else-if="!pluginError" size="sm" :description="loading ? '正在读取插件…' : '尚未启用全局工具'" />
      </SCard>
    </div>
    <p class="muted">需要检查代码或 Git 状态时，在「工作区管理」中选择工作区。</p>
  </section>
</template>

<style scoped>
.home { display: grid; gap: 20px; align-content: start; }
.shortcuts, .columns { display: grid; gap: 14px; grid-template-columns: repeat(3,minmax(0,1fr)); }
.columns { grid-template-columns: minmax(0,1.25fr) minmax(0,1fr); align-items: start; }
.shortcut { justify-content: flex-start; min-height: 74px; padding: 14px 18px; gap: 14px; text-align: left; background: var(--loom-panel); }
.shortcut :deep(svg) { width: 21px; height: 21px; color: var(--loom-accent); }
small { display: block; margin-top: 3px; font-size: 12px; color: var(--loom-muted); font-weight: 400; }
.tools { display: grid; gap: 4px; }
.tools > * { justify-content: flex-start; min-height: 36px; }
.tools small { margin: 0 0 0 auto; }
ul { margin: 0; list-style: none; padding: 0; }
li { display: flex; justify-content: space-between; align-items: baseline; gap: 10px; padding: 10px 0; overflow-wrap: anywhere; }
li small { flex: none; max-width: 40%; }
li + li { border-top: 1px solid var(--loom-border); }
@container (max-width: 690px) {
  .columns { grid-template-columns: 1fr; }
  .shortcut { justify-content: center; min-height: 48px; padding: 6px; gap: 6px; }
  .shortcut small { display: none; }
}
</style>
