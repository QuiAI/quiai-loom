<script setup lang="ts">
import { computed, onMounted, ref, shallowRef, watch } from 'vue';
import { SAlert, SButton, SButtonIcon, SCard, SEmpty, SInput, SSelect, STable, STag, type TableColumn } from '@vean/ui';
import type { LibraryLink, LibrarySource } from '@shadow/protocol';
import DocumentSourceDialog from './DocumentSourceDialog.vue';
import FeishuRecordsDialog from './FeishuRecordsDialog.vue';
import LibrarySourceDialog from './LibrarySourceDialog.vue';
import type { ConfirmationRequest } from './ConfirmActionDialog.vue';
import type { SourcePage } from '../modules/source-pages';
import { filterSourceRows, localSourceOwner, sourceBrowserData, sourceKinds, type SourceRow } from '../modules/source-browser';
import { desktopRead } from '../modules/desktopRead';
import { globalSources } from '../services/globalSources';
import { isTauriRuntime, openWorkspaceSourceLink, type RegisteredWorkspace, type WorkspaceSourceItem } from '../composables/useShadowBridge';

const props = defineProps<{
  page?: SourcePage;
  projectRoot: string;
  workspaces: RegisteredWorkspace[];
  ready: boolean;
  error: string;
  saveSource: (workspace: RegisteredWorkspace, item: WorkspaceSourceItem, previousAlias?: string) => Promise<void>;
  deleteSource: (workspace: RegisteredWorkspace, alias: string) => Promise<void>;
}>();
const emit = defineEmits<{
  requestConfirm: [request: ConfirmationRequest];
  notify: [message: string];
  archived: [];
}>();
const desktop = isTauriRuntime();
const library = shallowRef<LibrarySource[]>([]);
const libraryError = ref('');
const loading = ref(false);
const scope = ref('all');
const search = ref('');
const browser = computed(() => sourceBrowserData(props.ready ? props.workspaces : [], library.value, /Windows/i.test(navigator.userAgent)));
const rows = computed(() => filterSourceRows(browser.value.rows, scope.value, search.value, props.page?.kinds));
const activeKey = ref('');
const preview = computed(() => rows.value.find(row => row.key === activeKey.value));
type Editor = {
  entry?: LibrarySource;
  importSource?: LibraryLink;
  local?: { owner: RegisteredWorkspace; source: LibraryLink; save: (source: LibraryLink) => Promise<void> };
};
const editor = shallowRef<Editor>();
const externalLinkIcon = {
  width: 24, height: 24,
  body: '<g fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M15 3h6v6m0-6L10 14"/><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/></g>',
};
const columns: TableColumn<SourceRow>[] = [
  { accessorKey: 'source', header: '资料名称' },
  { accessorKey: 'attribution', header: '归属' },
  { accessorKey: 'key', header: '操作', align: 'end' },
];
let requestId = 0;
async function reload() {
  if (!desktop) return;
  const id = ++requestId;
  loading.value = true;
  libraryError.value = '';
  try {
    const result = await desktopRead(globalSources({ action: 'list', all: true }), '资料库暂时无法连接，请刷新重试。');
    if (id === requestId) library.value = result.entries;
  } catch {
    if (id !== requestId) return;
    libraryError.value = '资料库暂时无法连接，请刷新重试。';
  } finally {
    if (id === requestId) loading.value = false;
  }
}
onMounted(reload);
watch(() => browser.value.options, options => {
  if (!options.some(item => item.value === scope.value)) scope.value = 'all';
});
watch([scope, search], () => { activeKey.value = ''; });
watch(preview, (next, before) => {
  if (before && (!next || before.source.url !== next.source.url || before.entry?.revision !== next.entry?.revision)) {
    activeKey.value = '';
  }
});

function edit(row: SourceRow) {
  if (row.entry) {
    editor.value = { entry: row.entry };
    return;
  }
  editor.value = { local: {
    owner: row.owner, source: row.source,
    save: item => {
      const owner = localSourceOwner(row, props.workspaces);
      if (item.alias !== row.source.alias && owner.sources.some(source => source.alias === item.alias)) {
        throw new Error('此工作区已使用该别名。');
      }
      return props.saveSource(owner, item, row.source.alias);
    },
  } };
}
async function saved(entry?: LibrarySource) {
  const shared = !!editor.value?.importSource;
  editor.value = undefined;
  if (entry) await reload();
  emit('notify', shared ? '已复制到资料库，原工作区链接保留。' : '已保存链接。');
}
async function open(source: LibraryLink) {
  try { await openWorkspaceSourceLink(source.url); }
  catch (reason) { emit('notify', '打开链接失败，' + (reason instanceof Error ? reason.message : String(reason))); }
}
function remove(row: SourceRow) {
  const { source, owner, entry } = row;
  emit('requestConfirm', {
    title: (entry ? '移除资料库链接' : '删除工作区链接') + '「' + source.label + '」？',
    message: owner
      ? '仅从「' + owner.name + '」(' + owner.path + ') 删除别名 ' + source.alias + '，其他工作区和资料库的链接保留。'
      : '将从资料库移除该链接和相应的 Agent 授权。工作区单独登记的链接会保留。',
    confirmLabel: entry ? '确认移除' : '确认删除',
    danger: true,
    onConfirm: async () => {
      if (entry) {
        await globalSources({ action: 'remove', id: entry.id, revision: entry.revision, confirmed: true });
        await reload();
      } else {
        await props.deleteSource(localSourceOwner(row, props.workspaces), source.alias);
      }
      emit('notify', '已移除链接 ' + source.label);
    },
  });
}
</script>

<template>
  <section class="page-content">
    <header class="loom-workspace-heading">
      <h1>{{ page?.label ?? '资料库' }}</h1>
      <slot />
    </header>
    <slot name="account" />
    <div class="source-toolbar">
      <SSelect v-model="scope" size="sm" :items="browser.options" :trigger-props="{ 'aria-label': '筛选资料工作区' }" />
      <SInput v-model="search" size="sm" clearable placeholder="搜索名称、别名、链接或用途"
        :control-props="{ 'aria-label': '搜索资料源' }" />
      <SButton v-if="desktop" size="sm" variant="ghost" :disabled="loading" @click="reload">刷新资料库</SButton>
      <SButton size="sm" color="primary" @click="editor = {}">+ 添加链接</SButton>
    </div>
    <SAlert v-if="libraryError" color="destructive" :description="libraryError" role="alert" />
    <p v-if="!desktop" class="muted">浏览器仅显示工作区登记。请在桌面端查看和添加资料库链接。</p>
    <p v-if="loading || (!ready && !error)" class="muted" role="status">正在读取资料…</p>
    <FeishuRecordsDialog v-if="preview?.source.kind === 'feishu-table'" :key="preview.key"
      :read-only="!!preview.entry" :source="preview.source" :project-root="preview.owner?.path ?? ''"
      @close="activeKey = ''" @request-confirm="emit('requestConfirm', $event)" @archived="emit('archived')" />
    <DocumentSourceDialog v-else-if="preview" :key="preview.key" :inline="preview.source.kind === 'lanhu'"
      :source="preview.source" :project-root="preview.owner?.path ?? ''" :library-entry="preview.entry"
      @close="activeKey = ''" @request-confirm="emit('requestConfirm', $event)" />

    <SCard v-if="rows.length" class="loom-source-list" :scrollable="false">
      <STable :data="rows" :columns="columns" :row-key="row => row.key"
        size="sm" rounded :content-props="{ 'aria-label': '资料源列表' }" :ui="{ content: 'source-browser-table' }">
        <template #source="{ row }">
          <strong class="source-ellipsis" :title="row.source.url">{{ row.source.label }}</strong>
          <span class="muted source-ellipsis" :title="row.source.purpose || row.source.alias">
            {{ sourceKinds[row.source.kind]?.label || '自定义' }} · {{ row.source.alias }} · {{ row.source.releaseVersion }}
          </span>
        </template>
        <template #attribution="{ row }">
          <STag size="sm" variant="soft" :color="row.entry?.global ? 'primary' : 'secondary'"
            :title="row.owner?.path ?? row.attribution" class="scope-tag">
            <span class="source-ellipsis">{{ row.attribution }}</span>
          </STag>
          <span class="source-ellipsis muted">
            {{ row.owner ? '工作区登记' : row.entry.agentProjects.length || row.entry.agentGroups.length ? '资料库 · Agent 只读' : '资料库 · 未授权 Agent' }}
          </span>
        </template>
        <template #key="{ row }">
          <div class="source-actions">
            <SButton v-if="(row.owner || row.entry.global) && ['api-doc', 'scenario', 'lanhu', 'feishu-table'].includes(row.source.kind)"
              size="sm" variant="outline" @click="activeKey = row.key">
              {{ row.source.kind === 'feishu-table' ? (row.owner ? '查看 / 管理' : '查看') : row.source.kind === 'lanhu' ? '查看目录' : '试读 / 登录' }}
            </SButton>
            <SButtonIcon :icon="externalLinkIcon" variant="outline" size="sm" :aria-label="'打开来源「' + row.source.label + '」'"
              title="在浏览器中打开" @click="open(row.source)" />
            <SButton v-if="row.owner" variant="pure" size="sm" title="共享到资料库"
              @click="editor = { importSource: row.source }">共享</SButton>
            <SButton variant="pure" size="sm" @click="edit(row)">编辑</SButton>
            <SButton variant="pure" size="sm" @click="remove(row)">{{ row.owner ? '删除' : '移除' }}</SButton>
          </div>
        </template>
      </STable>
    </SCard>
    <SEmpty v-else-if="ready && !loading && !error && !libraryError" size="sm"
      :description="search || scope !== 'all' ? '没有匹配的资料，请调整筛选条件。' : '暂无资料，可点击「+ 添加链接」登记。'" />
    <slot name="tasks" />
    <LibrarySourceDialog v-if="editor" :project-root="projectRoot" v-bind="editor" :workspaces="workspaces" :kinds="page?.kinds"
      @close="editor = undefined" @saved="saved" />
  </section>
</template>

<style scoped>
.source-toolbar { display: grid; align-items: center; gap: 10px; grid-template-columns: minmax(9rem, 13rem) minmax(10rem, 1fr) auto auto; }
.source-toolbar > * { min-width: 0; }
.source-actions { flex-wrap: wrap; }
.source-ellipsis.muted { font-size: 12px; margin-top: 4px; }
.scope-tag { max-width: 100%; }
.loom-source-list :deep(.source-browser-table) { inline-size: 100%; table-layout: fixed; }
.loom-source-list :deep(.source-browser-table th:nth-child(2)) { inline-size: 26%; }
.loom-source-list :deep(.source-browser-table th:nth-child(3)) { inline-size: min(20rem, 42%); }
@media (max-width: 900px) {
  .source-toolbar { grid-template-columns: minmax(8rem, 1fr) minmax(8rem, 2fr); }
}
</style>
