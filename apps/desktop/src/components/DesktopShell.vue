<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue';
import { SButton, SIcon, useTheme } from '@vean/ui';
import type { TabArrangement } from '../composables/usePluginMarketplace';
import SidebarItem from './SidebarItem.vue';
import DynamicNavTabs from './DynamicNavTabs.vue';
import { navigationIcon } from './navigationIcons';
import CommandPalette, { type PaletteCommand } from './CommandPalette.vue';
import { pluginIcon } from './plugins/pluginIcons';

interface NavigationItem {
  id: string;
  label: string;
  count?: number;
  notice?: string;
}

const props = defineProps<{
  tabs: NavigationItem[];
  sourceTabs: NavigationItem[];
  dynamicTabs: NavigationItem[];
  pins: string[];
  tools: NavigationItem[];
  system: NavigationItem[];
  destinations: NavigationItem[];
  active: string;
  version: string;
  shortcutsEnabled: boolean;
  commands: PaletteCommand[];
}>();
const emit = defineEmits<{ navigate: [id: string]; execute: [id: string]; arrange: [id: string, action: TabArrangement] }>();

const { effectiveMode, setMode } = useTheme('DesktopShell');
const canvas = ref<HTMLElement>();
watch(() => props.active, () => canvas.value?.scrollTo(0, 0));
const searching = ref(false);
const libraryOpen = ref(true);
watch(() => props.active, id => {
  if (id === 'library' || id.startsWith('sources-')) libraryOpen.value = true;
});
const shortcutLabel = /Macintosh/i.test(navigator.userAgent) ? '⌘ K' : 'Ctrl+K';
const compactKey = 'quiteer-loom:compact-sidebar';
const compact = ref(localStorage.getItem(compactKey) === 'true');
const narrowScreen = window.matchMedia('(max-width: 940px)');
const narrow = ref(narrowScreen.matches);
const expanded = ref(false);
const collapsed = computed(() => narrow.value ? !expanded.value : compact.value);
const toggleLabel = computed(() => collapsed.value ? '展开侧栏' : '收起侧栏');

function syncWidth() {
  narrow.value = narrowScreen.matches;
  expanded.value = false;
}

function toggleSidebar() {
  if (narrow.value) expanded.value = !expanded.value;
  else {
    compact.value = !compact.value;
    localStorage.setItem(compactKey, String(compact.value));
  }
}

function navigate(id: string) {
  if (id === 'library') libraryOpen.value = true;
  expanded.value = false;
  emit('navigate', id);
}

const commands = computed<PaletteCommand[]>(() => [
  ...props.commands.filter(item => item.group === '快捷操作'),
  ...props.destinations.map((item): PaletteCommand => ({
    ...item, id: 'page:' + item.id, group: '切换页面', icon: 'lucide:panels-top-left', keywords: item.id,
  })),
  ...props.commands.filter(item => item.group !== '快捷操作'),
]);

async function execute(id: string) {
  searching.value = false;
  await nextTick();
  if (id === 'theme') setMode(effectiveMode.value === 'dark' ? 'light' : 'dark');
  else if (id.startsWith('page:')) navigate(id.slice(5));
  else emit('execute', id);
}

function shortcuts(event: KeyboardEvent) {
  if (event.key === 'Escape' && expanded.value && !event.defaultPrevented) expanded.value = false;
  if (!props.shortcutsEnabled || event.defaultPrevented || event.isComposing || !(event.ctrlKey || event.metaKey)
    || event.key.toLowerCase() !== 'k' || document.querySelector('[aria-modal="true"], dialog[open]')) return;
  event.preventDefault();
  expanded.value = false;
  searching.value = true;
}

onMounted(() => {
  window.addEventListener('keydown', shortcuts);
  narrowScreen.addEventListener('change', syncWidth);
});
onUnmounted(() => {
  window.removeEventListener('keydown', shortcuts);
  narrowScreen.removeEventListener('change', syncWidth);
});
</script>

<template>
  <div class="desktop-shell" :class="{ 'is-compact': collapsed, 'is-expanded': expanded }">
    <div v-if="expanded" class="loom-nav-backdrop" aria-hidden="true" @click="expanded = false" />
    <nav id="desktop-navigation" class="loom-sidebar" aria-label="工作台主导航">
      <div class="loom-sidebar-head">
        <SButton class="loom-brand" size="sm" variant="ghost" aria-label="Quiteer Loom" @click="navigate('overview')">
          <span class="loom-brand-mark" aria-hidden="true" />
          <span class="loom-brand-name">Quiteer Loom</span>
        </SButton>
      </div>
      <div class="loom-sidebar-scroll">
        <div class="loom-nav-group" role="group" aria-label="常用功能">
          <template v-for="item in tabs" :key="item.id">
            <template v-if="item.id === 'library' && sourceTabs.length">
              <div class="library-parent">
                <SidebarItem :item="item" :active="active" @navigate="navigate" />
                <SButton v-if="!collapsed" size="xs" variant="ghost" :aria-expanded="libraryOpen"
                  :aria-label="libraryOpen ? '收起资料库' : '展开资料库'" aria-controls="library-pages"
                  @click="libraryOpen = !libraryOpen">
                  <SIcon :icon="navigationIcon('next')" aria-hidden="true" />
                </SButton>
              </div>
              <div v-show="libraryOpen || collapsed" id="library-pages" role="group" aria-label="资料库子目录">
                <SidebarItem v-for="page in sourceTabs" :key="page.id" :item="page" :active="active" @navigate="navigate" />
              </div>
            </template>
            <SidebarItem v-else :item="item" :active="active" @navigate="navigate" />
          </template>
        </div>
        <div v-if="dynamicTabs.length || tools.length" class="loom-nav-group" role="group" aria-label="工具">
          <div class="loom-nav-heading">工具</div>
          <DynamicNavTabs v-if="dynamicTabs.length" :tabs="dynamicTabs" :active="active" :pins="pins"
            @navigate="navigate" @arrange="(id, action) => emit('arrange', id, action)" />
          <SidebarItem v-for="item in tools" :key="item.id" :item="item" :active="active" @navigate="navigate" />
        </div>
      </div>
      <div class="loom-nav-group loom-nav-bottom">
        <slot name="update" />
        <SidebarItem v-for="item in system" :key="item.id" :item="item" :active="active" @navigate="navigate" />
      </div>
    </nav>

    <header class="loom-topbar">
      <SButton class="loom-sidebar-toggle" variant="ghost" size="sm" :title="toggleLabel" :aria-label="toggleLabel"
        aria-controls="desktop-navigation" :aria-expanded="!collapsed" @click="toggleSidebar">
        <SIcon :icon="navigationIcon('sidebar')" aria-hidden="true" />
      </SButton>
      <div class="loom-top-actions">
        <SButton class="loom-search" aria-label="搜索工作台" title="搜索工作台" variant="outline" size="sm" @click="searching = true">
          <SIcon :icon="pluginIcon('lucide:search')" aria-hidden="true" />
          <span class="loom-search-label">搜索工作台</span><kbd v-if="shortcutsEnabled">{{ shortcutLabel }}</kbd>
        </SButton>
        <slot name="actions" />
      </div>
    </header>

    <main ref="canvas" class="desktop-canvas" aria-label="工作台内容">
      <slot />
    </main>
    <footer class="loom-status"><slot name="status" /></footer>

    <CommandPalette v-if="searching" :commands="commands" :version="version"
      @dismiss="searching = false" @execute="execute" />
  </div>
</template>
