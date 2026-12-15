<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue';
import {
  SAlert,
  SButton,
  SCheckbox,
  SClipboard,
  SDialog,
  SIcon,
  SInput,
  SSelect,
  STag,
  STree,
  STreeItem,
} from '@vean/ui';
import {
  inspectWorkspaceDocument,
  manageLanhuCatalog,
  openWorkspaceSourceLink,
  type LanhuCatalogPage,
  type LanhuCatalogState,
  type LanhuFailedPage,
  type LanhuQueueState,
  type WorkspaceSourceItem,
} from '../composables/useShadowBridge';
import DesktopPaneEmpty from './DesktopPaneEmpty.vue';
import { pluginIcon } from './plugins/pluginIcons';
import LanhuScheduleControl from './LanhuScheduleControl.vue';
import type { LanhuSchedule, LanhuScheduleInput, LibrarySource } from '@shadow/protocol';
import { inspectLibrarySource } from '../services/globalSources';

const props = defineProps<{ projectRoot: string; source: WorkspaceSourceItem; inline?: boolean; libraryEntry?: LibrarySource }>();
const emit = defineEmits<{
  close: [];
  requestConfirm: [value: { title: string; message: string; danger: boolean; confirmLabel: string; onConfirm: () => Promise<void> }];
}>();
const status = ref('');
const preview = ref('');
const previewTitle = ref('');
const error = ref('');
const loginStatus = ref('');
const busy = ref(false);
const lanhu = computed(() => props.source.kind === 'lanhu');
function catalogAction(action: 'schedule' | 'get' | 'sync' | 'enqueue' | 'enqueue-refresh' | 'retry-failed' | 'cancel' | 'page',
  options?: { selectedUrls?: string[]; pageUrl?: string; schedule?: LanhuScheduleInput }) {
  return props.libraryEntry
    ? inspectLibrarySource(props.libraryEntry, action, options)
    : manageLanhuCatalog(props.projectRoot, props.source.alias, action, options);
}
const schedule = ref<LanhuSchedule>();
const scheduleError = ref('');
let scheduleRevision = 0;
let scheduleTimer: ReturnType<typeof setTimeout>;
function updateSchedule(state?: LanhuSchedule) {
  clearTimeout(scheduleTimer);
  if (disposed) return;
  schedule.value = state;
  scheduleError.value = '';
  if (!lanhu.value) return;
  const revision = ++scheduleRevision;
  // Only poll status. The daemon owns all network pulls, even with the page closed.
  const poll = async () => {
    if (disposed || revision !== scheduleRevision) return;
    if (busy.value || queue.value?.running || document.hidden) {
      scheduleTimer = setTimeout(poll, 15000);
      return;
    }
    try {
      const result = await catalogAction('get');
      if (disposed || revision !== scheduleRevision) return;
      if (!busy.value && result.catalog) {
        const picked = new Set(selectedUrls.value);
        const ids = new Set(catalog.value?.pages.filter(p => picked.has(p.url)).map(p => p.playerUrl).filter(Boolean));
        catalog.value = result.catalog;
        selectedUrls.value = result.catalog.pages.filter(p => picked.has(p.url) || (p.playerUrl && ids.has(p.playerUrl))).map(p => p.url);
        updateDeadline(result.nextPullAt, result.serviceNextPullAt);
      }
      updateSchedule(result.schedule);
    } catch {
      if (disposed || revision !== scheduleRevision) return;
      scheduleError.value = '暂时无法读取计划，请检查本地服务。';
      scheduleTimer = setTimeout(poll, 60000);
    }
  };
  const wait = state?.running ? 5000 : 15000;
  scheduleTimer = setTimeout(poll, wait);
}
async function saveSchedule(value: LanhuScheduleInput) {
  const result = await catalogAction('schedule', { schedule: value }).catch(cause => {
    if (String(cause).includes('未知的蓝湖目录操作')) {
      throw new Error('当前服务版本不支持定时拉取，请退出并重启新版桌面端。');
    }
    throw cause;
  });
  if (!result.schedule) throw new Error('本地服务尚未支持定时拉取，请更新并重启服务。');
  scheduleRevision++;
  updateSchedule(result.schedule);
}
const catalog = ref<LanhuCatalogState | null>(null);
const queue = ref<LanhuQueueState | null>(null);
const syncBlocked = ref<Awaited<ReturnType<typeof manageLanhuCatalog>>['syncBlocked']>();
const localMode = computed(() => {
  if (syncBlocked.value === 'circuit_open') return '仅查看本地资料。更新前请在此来源的插件详情中恢复同步。';
  if (syncBlocked.value === 'disabled') return '仅查看本地资料。此来源所属范围未启用蓝湖。';
  if (syncBlocked.value) return '仅查看本地资料。暂时无法确认同步状态。';
  return '';
});
const selectedUrls = ref<string[]>([]);
const expandedKeys = ref<string[]>([]);
const treeFilter = ref('');
const treeScope = ref<'all' | 'selected' | 'synced' | 'stale' | 'missing' | 'blank' | 'history'>('all');
const screenshot = ref('');
const originNames = { manual: '手动拉取', scheduled: '定时同步', harness: 'Harness 拉取' };
const activePreviewUrl = ref('');
const screenshotPath = ref('');
const previewPending = ref(false);
const previewBlank = ref(false);
let previewRevision = 0;
const previewSearch = ref('');
const nextPullAt = ref(0);
const serviceNextPullAt = ref(0);
const now = ref(Date.now());
const remaining = computed(() => Math.max(0, Math.ceil((nextPullAt.value - now.value) / 60000)));
const serviceRemaining = computed(() => Math.max(0, Math.ceil((serviceNextPullAt.value - now.value) / 60000)));
let disposed = false;
let timer: ReturnType<typeof setTimeout>;
let queuePollTimer: ReturnType<typeof setTimeout>;
function updateDeadline(value = 0, serviceValue = 0) {
  clearTimeout(timer);
  if (disposed) return;
  nextPullAt.value = value;
  serviceNextPullAt.value = serviceValue;
  now.value = Date.now();
  const upcoming = [value, serviceValue].filter(ts => ts > now.value);
  if (upcoming.length) {
    const nearest = Math.min(...upcoming);
    timer = setTimeout(() => updateDeadline(value, serviceValue), Math.min(60000, nearest - now.value));
  }
}
onUnmounted(() => { disposed = true; clearTimeout(scheduleTimer); clearTimeout(timer); clearTimeout(queuePollTimer); });

function isDeprecatedTitle(title: string): boolean {
  return /(?:^|\/\s*)废弃(?:\s*\/|$)/.test(title);
}

interface LanhuTreeNode {
  value: string;
  label: string;
  isFolder: boolean;
  leafCount: number;
  leafUrls: string[];
  page?: LanhuCatalogPage;
  children?: LanhuTreeNode[];
}

const FOLDER_PREFIX = 'folder:';

function collectTreeMeta(nodes: LanhuTreeNode[]): string[] {
  const urls: string[] = [];
  for (const node of nodes) {
    if (node.isFolder && node.children) {
      node.leafUrls = collectTreeMeta(node.children);
      node.leafCount = node.leafUrls.length;
      urls.push(...node.leafUrls);
    } else {
      node.leafUrls = [node.value];
      node.leafCount = 1;
      urls.push(node.value);
    }
  }
  return urls;
}

function buildLanhuTree(pages: LanhuCatalogPage[], filterText: string): LanhuTreeNode[] {
  const term = filterText.trim().toLowerCase();
  const rootNodes: LanhuTreeNode[] = [];
  const folderMap = new Map<string, LanhuTreeNode>();

  for (const page of pages) {
    if (term && !page.title.toLowerCase().includes(term)) continue;
    const parts = page.title.split(' / ').map(s => s.trim()).filter(Boolean);
    if (parts.length <= 1) {
      rootNodes.push({ value: page.url, label: page.title, isFolder: false, leafCount: 1, leafUrls: [page.url], page });
      continue;
    }
    let parentChildren = rootNodes;
    let pathPrefix = '';
    for (let i = 0; i < parts.length - 1; i++) {
      pathPrefix = pathPrefix ? `${pathPrefix} / ${parts[i]}` : parts[i];
      const folderKey = `${FOLDER_PREFIX}${pathPrefix}`;
      let folderNode = folderMap.get(folderKey);
      if (!folderNode) {
        folderNode = { value: folderKey, label: parts[i], isFolder: true, leafCount: 0, leafUrls: [], children: [] };
        folderMap.set(folderKey, folderNode);
        parentChildren.push(folderNode);
      }
      parentChildren = folderNode.children!;
    }
    parentChildren.push({
      value: page.url,
      label: parts[parts.length - 1],
      isFolder: false,
      leafCount: 1,
      leafUrls: [page.url],
      page,
    });
  }
  collectTreeMeta(rootNodes);
  return rootNodes;
}

function collectFolderKeys(nodes: LanhuTreeNode[]): string[] {
  const allFolders: string[] = [];
  const walk = (list: LanhuTreeNode[]) => {
    for (const node of list) {
      if (node.isFolder) {
        allFolders.push(node.value);
        if (node.children) walk(node.children);
      }
    }
  };
  walk(nodes);
  return allFolders;
}

const isSynced = (p: LanhuCatalogPage) => !!p.syncedAt && !p.blank;
const scopes = computed(() => {
  const all = catalog.value?.pages ?? [];
  return {
    all, selected: selectedPages.value, synced: all.filter(isSynced),
    stale: all.filter(p => p.stale), missing: all.filter(p => !p.syncedAt),
    blank: all.filter(p => p.blank), history: catalog.value?.history ?? [],
  };
});
const labels = { all: '全部页面', synced: '已拉取', stale: '待更新', missing: '未拉取',
  blank: '空白页', selected: '已勾选', history: '未匹配的历史页' };
const scopeItems = computed(() => (Object.keys(labels) as Array<keyof typeof labels>)
  .map(value => ({ value, label: labels[value] + ' · ' + scopes.value[value].length })));
const visiblePages = computed(() => scopes.value[treeScope.value].filter(page =>
  page.title.toLowerCase().includes(treeFilter.value.trim().toLowerCase())));
const treeItems = computed(() => buildLanhuTree(visiblePages.value, ''));

const effectiveExpandedKeys = computed<string[]>({
  get: () => (treeFilter.value.trim() ? collectFolderKeys(treeItems.value) : expandedKeys.value),
  set: value => {
    if (!treeFilter.value.trim()) expandedKeys.value = value;
  },
});

const pageByUrl = computed(() => {
  const map = new Map<string, LanhuCatalogPage>();
  for (const page of catalog.value?.pages ?? []) map.set(page.url, page);
  for (const page of catalog.value?.history ?? []) map.set(page.url, page);
  return map;
});

const selectedPages = computed<LanhuCatalogPage[]>(() =>
  selectedUrls.value
    .filter(v => !v.startsWith(FOLDER_PREFIX))
    .map(url => pageByUrl.value.get(url))
    .filter((p): p is LanhuCatalogPage => Boolean(p)),
);

const selectionCooldown = computed(() => selectedPages.value.some(page => !page.syncedAt || page.stale) ? remaining.value : 0);
const selectedUrlSet = computed(() => new Set(selectedUrls.value));

function isNodeChecked(node: LanhuTreeNode): boolean {
  return node.leafUrls.length > 0 && node.leafUrls.every(url => selectedUrlSet.value.has(url));
}

function isNodeIndeterminate(node: LanhuTreeNode): boolean {
  return node.isFolder && node.leafUrls.some(url => selectedUrlSet.value.has(url)) && !isNodeChecked(node);
}

function toggleNodeSelection(node: LanhuTreeNode) {
  if (busy.value) return;
  const target = new Set(node.leafUrls);
  if (isNodeChecked(node)) {
    selectedUrls.value = selectedUrls.value.filter(url => !target.has(url));
  } else {
    selectedUrls.value = [...new Set([...selectedUrls.value, ...node.leafUrls])];
  }
}

function toggleNodeExpanded(folderKey: string) {
  if (treeFilter.value.trim()) return;
  expandedKeys.value = expandedKeys.value.includes(folderKey)
    ? expandedKeys.value.filter(key => key !== folderKey)
    : [...expandedKeys.value, folderKey];
}

const syncedTotal = computed(() => (catalog.value?.pages ?? []).filter(isSynced).length);

const activePreviewPage = computed(() => pageByUrl.value.get(activePreviewUrl.value));

watch(visiblePages, (pages, before) => {
  const previous = before?.find(p => p.url === activePreviewUrl.value);
  const current = pages.find(p => p.url === activePreviewUrl.value);
  const next = current ?? pages.find(p => isSynced(p) && !p.stale) ?? pages.find(isSynced) ?? pages[0];
  if (!next) {
    previewRevision++;
    activePreviewUrl.value = preview.value = screenshot.value = screenshotPath.value = '';
    previewPending.value = previewBlank.value = false;
  } else if (!current || !previous || previous.syncedAt !== next.syncedAt || previous.stale !== next.stale) {
    const folders = next.title.split(' / ').slice(0, -1);
    const keys = folders.map((_, i) => FOLDER_PREFIX + folders.slice(0, i + 1).join(' / '));
    expandedKeys.value = [...new Set([...expandedKeys.value, ...keys])];
    void previewCachedPage(next);
  }
});

const parsedPreviewBlocks = computed(() => {
  const normalized = preview.value.replace(/\r\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
  if (!normalized) return [];
  const term = previewSearch.value.trim().toLowerCase();
  return normalized
    .split(/\n{2,}/)
    .map(block => block.trim())
    .filter(Boolean)
    .filter(block => !term || block.toLowerCase().includes(term));
});

const failedPages = computed<LanhuFailedPage[]>(() => {
  if (queue.value?.running) return [];
  // A completed queue may cover only one page. The catalog owns the full retry list.
  return catalog.value?.failedPages ?? queue.value?.failedPages ?? [];
});
const failuresByUrl = computed(() => new Map(failedPages.value.map(page => [
  page.url, page.reason?.includes('Target page, context or browser has been closed')
    ? '上次拉取中断，可手动重试。' : page.reason || '上次同步未完成',
])));
function pad2(value: number): string {
  return String(value).padStart(2, '0');
}

function formatSyncTime(ts?: number): string {
  if (!ts) return '';
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return '';
  const currentYear = new Date().getFullYear();
  const mmdd = `${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
  return d.getFullYear() === currentYear ? mmdd : `${d.getFullYear()}-${mmdd}`;
}

function formatFullSyncTime(ts?: number): string {
  if (!ts) return '';
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return '';
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}`;
}

function selectActivePages() {
  const pages = catalog.value?.pages ?? [];
  selectedUrls.value = pages.filter(p => !isDeprecatedTitle(p.title)).map(p => p.url);
}

function selectAllPages() {
  selectedUrls.value = (catalog.value?.pages ?? []).map(p => p.url);
}

function clearSelection() {
  selectedUrls.value = [];
}

function initExpandedFolders(pages: LanhuCatalogPage[]) {
  const keys = new Set<string>();
  for (const page of pages) {
    const parts = page.title.split(' / ').map(s => s.trim()).filter(Boolean);
    if (parts.length > 1 && !isDeprecatedTitle(parts[0])) {
      keys.add(`${FOLDER_PREFIX}${parts[0]}`);
    }
  }
  expandedKeys.value = [...keys];
}

function scheduleQueuePoll(autoOpenUrls?: string[]) {
  clearTimeout(queuePollTimer);
  if (disposed) return;
  queuePollTimer = setTimeout(async () => {
    if (disposed) return;
    try {
      const res = await catalogAction('get');
      syncBlocked.value = res.syncBlocked;
      if (res.catalog) catalog.value = res.catalog;
      queue.value = res.queue ?? null;
      updateDeadline(res.nextPullAt, res.serviceNextPullAt);
      if (res.queue?.running) {
        status.value = res.compactText;
        scheduleQueuePoll(autoOpenUrls);
        return;
      }
      if (res.queue?.lastError) {
        // Only an operation initiated here should raise a new alert.
        if (autoOpenUrls && !res.queue.cancelled) error.value = res.queue.lastError;
        status.value = res.compactText;
      } else if (res.queue && res.queue.completed > 0) {
        status.value = `已完成队列拉取，本次同步 ${res.queue.completed} 页${res.queue.skipped ? `（跳过已缓存 ${res.queue.skipped} 页）` : ''}。`;
        if (autoOpenUrls?.length && res.catalog) {
          const firstSynced = res.catalog.pages.find(p => autoOpenUrls.includes(p.url) && p.syncedAt);
          if (firstSynced && (!activePreviewPage.value?.syncedAt || autoOpenUrls.includes(activePreviewUrl.value))) {
            await previewCachedPage(firstSynced);
          }
        }
      } else {
        status.value = res.compactText;
      }
    } catch (e) {
      error.value = String(e);
    }
  }, 1200);
}

async function loadCatalog(syncNow = false) {
  if (busy.value) return;
  busy.value = true;
  error.value = '';
  if (syncNow) status.value = '正在拉取蓝湖目录树…';
  try {
    const res = await catalogAction(syncNow ? 'sync' : 'get');
    if (!syncNow) updateSchedule(res.schedule);
    syncBlocked.value = res.syncBlocked;
    catalog.value = res.catalog ?? null;
    queue.value = res.queue ?? null;
    if (res.catalog) {
      selectedUrls.value = [...res.catalog.selectedUrls];
      initExpandedFolders(res.catalog.pages);
    }
    updateDeadline(res.nextPullAt, res.serviceNextPullAt);
    status.value = res.compactText;
    if (res.queue?.running) scheduleQueuePoll();
  } catch (e) {
    error.value = String(e);
  } finally {
    busy.value = false;
  }
}

async function pullSelected(refresh = false, single?: string) {
  if (busy.value || queue.value?.running || (!single && !selectedPages.value.length)) return;
  busy.value = true;
  error.value = '';
  const urls = single ? [single] : selectedPages.value.map(p => p.url);
  try {
    const res = await catalogAction(refresh ? 'enqueue-refresh' : 'enqueue', single ? { pageUrl: single } : { selectedUrls: urls });
    if (res.catalog) {
      catalog.value = res.catalog;
      if (!single) selectedUrls.value = [...res.catalog.selectedUrls];
    }
    queue.value = res.queue ?? null;
    updateDeadline(res.nextPullAt, res.serviceNextPullAt);
    status.value = res.compactText;
    if (res.queue?.running) {
      scheduleQueuePoll(urls);
    }
  } catch (e) {
    error.value = String(e);
  } finally {
    busy.value = false;
  }
}

async function retryFailedPages() {
  if (busy.value || queue.value?.running || !failedPages.value.length) return;
  busy.value = true;
  error.value = '';
  const retryUrls = failedPages.value.map(p => p.url);
  try {
    const res = await catalogAction('retry-failed');
    if (res.catalog) catalog.value = res.catalog;
    queue.value = res.queue ?? null;
    updateDeadline(res.nextPullAt, res.serviceNextPullAt);
    status.value = res.compactText;
    if (res.queue?.running) {
      scheduleQueuePoll(retryUrls);
    }
  } catch (e) {
    error.value = String(e);
  } finally {
    busy.value = false;
  }
}

async function cancelQueue() {
  try {
    const res = await catalogAction('cancel');
    queue.value = res.queue ?? null;
    status.value = res.compactText;
  } catch (e) {
    error.value = String(e);
  }
}

async function previewCachedPage(page: LanhuCatalogPage) {
  const revision = ++previewRevision;
  error.value = '';
  activePreviewUrl.value = page.url;
  preview.value = '';
  previewBlank.value = false;
  previewSearch.value = '';
  screenshotPath.value = '';
  screenshot.value = '';
  previewPending.value = Boolean(page.syncedAt);
  if (!page.syncedAt) return;
  try {
    const res = await catalogAction('page', { pageUrl: page.url });
    if (disposed || revision !== previewRevision) return;
    previewTitle.value = res.page?.title ?? page.title;
    preview.value = res.page?.body ?? '';
    if (res.page?.blank === true && res.page.body === '') previewBlank.value = true;
    screenshotPath.value = res.page?.screenshotPath ?? '';
    screenshot.value = res.page?.screenshot?.startsWith('data:image/png;base64,') ? res.page.screenshot : '';
  } catch (e) {
    if (!disposed && revision === previewRevision) error.value = String(e);
  } finally {
    if (!disposed && revision === previewRevision) previewPending.value = false;
  }
}

async function openPreviewPageUrl(page: { url: string; playerUrl?: string }) {
  try {
    const target = page.playerUrl
      || (/^https:\/\/axure-file\.lanhuapp\.com\//i.test(page.url) ? props.source.url : page.url);
    await openWorkspaceSourceLink(target);
  } catch (e) {
    error.value = String(e);
  }
}

async function run(action: 'read' | 'refresh' | 'start' | 'finish' | 'status' | 'forget') {
  if (busy.value) return;
  busy.value = true;
  error.value = '';
  if (action === 'read' || action === 'forget') {
    preview.value = '';
    previewTitle.value = '';
  }
  try {
    const result = props.libraryEntry
      ? await inspectLibrarySource(props.libraryEntry, action === 'refresh' ? 'read' : action, { confirmed: action === 'forget' })
      : await inspectWorkspaceDocument(props.projectRoot, props.source.alias, action);
    if (action === 'read' || action === 'refresh') {
      preview.value = result.compactText;
      previewTitle.value = '文档正文';
      updateDeadline(result.nextPullAt);
    } else {
      loginStatus.value = result.compactText;
      status.value = result.compactText;
      if (action === 'finish') updateDeadline(0);
    }
  } catch (e) {
    error.value = String(e);
  } finally {
    busy.value = false;
  }

}

function forget() {
  emit('requestConfirm', { title: '清除本站登录？', message: props.libraryEntry
    ? '全局资料库中同一站点的链接都需要重新登录。' : '此工作区中同一站点的链接都将需要重新登录。',
    danger: true, confirmLabel: '清除登录', onConfirm: () => run('forget') });
}

onMounted(async () => {
  await run('status');
  if (lanhu.value && !disposed) await loadCatalog(false);
});
</script>

<template>
  <component :is="inline ? 'section' : SDialog"
    v-bind="inline ? { 'aria-label': '蓝湖原型工作区' } : { open: true, title: source.label, class: 'loom-dialog' }"
    @update:open="(open: boolean) => { if (!open && !busy) emit('close') }">
    <div class="section-stack" :aria-busy="busy">
      <header v-if="inline" class="loom-workspace-heading">
        <h2>{{ source.label }}</h2>
        <SButton variant="ghost" size="sm" :disabled="busy" @click="emit('close')">收起来源</SButton>
      </header>
      <div class="lanhu-topbar">
        <div class="inline-group">
          <STag v-if="catalog?.updatedAt" variant="soft" size="sm" :title="formatFullSyncTime(catalog.updatedAt)">
            缓存更新于 {{ formatSyncTime(catalog.updatedAt) }}
          </STag>
          <span v-if="localMode" class="muted">{{ localMode }}</span>
          <STag v-else-if="serviceRemaining" color="warning" variant="soft" size="sm">HTTP 429 · {{ serviceRemaining }} 分钟后重试</STag>
          <span v-if="!lanhu || !catalog || queue?.running" class="muted" role="status">{{ busy ? (status || '处理中…') : status }}</span>
        </div>
        <div v-if="!localMode" class="inline-group">
          <SButton v-if="lanhu && failedPages.length" variant="outline" size="sm" :disabled="busy || serviceRemaining > 0" @click="retryFailedPages">
            重试未完成页 ({{ failedPages.length }})
          </SButton>
          <SButton v-if="lanhu" class="loom-primary-action" size="sm" :disabled="busy || queue?.running || serviceRemaining > 0" @click="loadCatalog(true)">同步目录</SButton>
          <SButton v-else class="loom-primary-action" size="sm" :disabled="busy" @click="run('read')">试读文档</SButton>
          <LanhuScheduleControl v-if="lanhu" :schedule="schedule" :save="saveSchedule" :blocked="false" />
          <SButton variant="outline" size="sm" :disabled="busy" @click="run('start')">登录此站点</SButton>
          <SButton v-if="loginStatus === '等待完成登录'" variant="outline" size="sm" :disabled="busy" @click="run('finish')">完成登录</SButton>
          <SButton v-if="loginStatus.includes('已保存')" variant="ghost" size="sm" :disabled="busy" @click="forget">清除登录</SButton>
        </div>
        <LanhuScheduleControl v-else-if="schedule?.enabled" :schedule="schedule" :save="saveSchedule" blocked />
      </div>
      <div v-if="schedule?.enabled" class="inline-group muted" role="status">
        <small>上次定时同步 {{ formatFullSyncTime(schedule.lastSyncAt) || '尚未执行' }}</small>
        <small v-if="schedule.paused">切回此工作区后继续</small>
        <small v-else-if="schedule.running">正在定时拉取…</small>
        <small v-else>下次计划 {{ formatFullSyncTime(schedule.nextRunAt) }}</small>
        <small v-if="schedule.message">{{ schedule.message }}</small>
      </div>
      <SAlert v-if="scheduleError || (!schedule?.enabled && schedule?.message)" color="warning"
        :description="scheduleError || schedule?.message" role="alert" />

      <p v-if="loginStatus === '等待完成登录'" class="muted" role="status">请在独立浏览器中登录并保持窗口打开，再点击「完成登录」。</p>
      <SAlert v-if="error" color="destructive" :description="error" role="alert" />
      <SAlert v-if="lanhu && queue?.running" color="info" variant="soft" :description="`已完成 ${queue.completed} / ${queue.total} 页`">
        <template #trailing><SButton size="sm" variant="outline" @click="cancelQueue">停止队列</SButton></template>
      </SAlert>

      <div v-if="lanhu" class="loom-lanhu-grid">
        <section class="loom-lanhu-panel" aria-label="原型目录树">
          <header class="lanhu-pane-head">
            <SInput v-model="treeFilter" size="sm" placeholder="搜索页面…" :control-props="{ 'aria-label': '筛选蓝湖目录' }" clearable />
            <SSelect v-model="treeScope" size="sm" :items="scopeItems" :trigger-props="{ 'aria-label': '蓝湖目录范围' }" />
            <span class="muted">已拉取 {{ syncedTotal }} / {{ scopes.all.length }} 页 · 待更新 {{ scopes.stale.length }} 页</span>
          </header>
          <div class="lanhu-pane-body">
            <DesktopPaneEmpty v-if="!treeItems.length" :description="catalog?.pages.length ? '没有匹配的目录或页面' : localMode ? '暂无本地目录' : '同步目录后可在这里选择原型页面'" />
            <STree v-else v-model:expanded="effectiveExpandedKeys" :items="treeItems" multiple aria-label="原型页面">
              <template #item="{ item }">
                <STreeItem :value="item.value" :level="item.level" disabled-select disabled-toggle>
                  <div class="lanhu-tree-row" :data-active="item.value === activePreviewUrl"
                    :style="{ paddingInlineStart: `${(item.level - 1) * .8}rem` }">
                    <SButton v-if="item.data.isFolder" class="lanhu-folder-toggle" size="sm" variant="ghost" color="secondary"
                      :aria-label="effectiveExpandedKeys.includes(item.value) ? '收起目录' : '展开目录'"
                      :aria-expanded="effectiveExpandedKeys.includes(item.value)" @click.stop="toggleNodeExpanded(item.value)"
                      @keydown.enter.stop @keydown.space.stop>
                      <SIcon :icon="pluginIcon('lucide:chevron-right')" aria-hidden="true" />
                    </SButton>
                    <SCheckbox v-if="treeScope !== 'history'" :model-value="isNodeChecked(item.data)" :indeterminate="isNodeIndeterminate(item.data)"
                      shape="square" size="sm" :disabled="busy" :aria-label="'勾选 ' + item.data.label"
                      @click.stop @update:model-value="toggleNodeSelection(item.data)" />
                    <SButton v-if="item.data.page" class="loom-lanhu-label" size="sm" variant="ghost" :title="item.data.page.title"
                      :aria-pressed="item.value === activePreviewUrl" @click.stop="previewCachedPage(item.data.page)">
                      {{ item.data.label }}
                    </SButton>
                    <span v-else class="lanhu-tree-label" :title="item.data.label">{{ item.data.label }}</span>
                    <span v-if="item.data.isFolder" class="lanhu-tree-count">{{ item.data.leafCount }}</span>
                    <STag v-else-if="item.data.page?.stale" color="warning" variant="soft" size="sm">历史</STag>
                    <STag v-else-if="item.data.page?.blank" variant="soft" size="sm">空白</STag>
                    <STag v-else-if="failuresByUrl.has(item.value)" variant="soft" size="sm" :title="failuresByUrl.get(item.value)">{{ item.data.page?.syncedAt ? '有缓存 · 待更新' : '待重试' }}</STag>
                    <STag v-else-if="item.data.page?.syncedAt && !item.data.page.blank" color="success" variant="soft" size="sm"
                      :title="formatFullSyncTime(item.data.page.syncedAt)">已同步</STag>
                  </div>
                </STreeItem>
              </template>
            </STree>
          </div>
          <footer v-if="catalog?.pages.length && treeScope !== 'history'" class="loom-lanhu-footer">
            <span class="muted">勾选 {{ selectedPages.length }} 页</span>
            <div class="inline-group">
              <SButton size="xs" variant="ghost" :disabled="busy" @click="selectActivePages">全选有效</SButton>
              <SButton size="xs" variant="ghost" :disabled="busy" @click="selectAllPages">全选</SButton>
              <SButton size="xs" variant="ghost" :disabled="busy" @click="clearSelection">清空</SButton>
            </div>
          </footer>
        </section>
        <section class="loom-lanhu-panel" aria-label="原型缓存预览">
          <header class="lanhu-pane-head">
            <div class="inline-group">
              <strong>{{ activePreviewPage?.title || '原型缓存预览' }}</strong>
              <span v-if="activePreviewPage?.charCount != null && !activePreviewPage.blank" class="muted">{{ activePreviewPage.charCount }} 字</span>
            </div>
            <span v-if="activePreviewPage?.syncedAt" class="muted">
              {{ activePreviewPage.origin ? originNames[activePreviewPage.origin] : '本地缓存' }} · {{ formatFullSyncTime(activePreviewPage.syncedAt) }}
              {{ activePreviewPage.stale ? ' · 历史正文，当前版本未核对' : '' }}
            </span>
            <SInput v-if="preview" v-model="previewSearch" size="sm" placeholder="搜索当前页解析内容…" :control-props="{ 'aria-label': '搜索当前页解析内容' }" clearable />
          </header>
          <div class="loom-lanhu-canvas">
            <DesktopPaneEmpty v-if="previewPending" description="正在读取本地缓存…" />
            <DesktopPaneEmpty v-else-if="!activePreviewPage" description="选择目录中的页面查看本地缓存" />
            <DesktopPaneEmpty v-else-if="previewBlank" description="此页为空" />
            <DesktopPaneEmpty v-else-if="!parsedPreviewBlocks.length" :description="previewSearch ? '没有匹配的内容片段' : failuresByUrl.get(activePreviewUrl) || (activePreviewPage.syncedAt ? '页面缓存没有可显示的正文' : '该页面尚未拉取到本地')" />
            <article v-else class="loom-lanhu-preview-text" aria-label="缓存正文">
              <img v-if="screenshot" :src="screenshot" alt="蓝湖原型截图" style="display:block;width:100%;margin-bottom:1rem" />
              <p v-for="(block, index) in parsedPreviewBlocks" :key="index">{{ block }}</p>
            </article>
          </div>
          <footer class="loom-lanhu-footer">
            <div class="inline-group">
              <SButton v-if="activePreviewPage && !localMode && treeScope !== 'history'" size="sm" variant="outline"
                :disabled="busy || queue?.running || remaining > 0" @click="pullSelected(true, activePreviewUrl)">
                {{ activePreviewPage.syncedAt ? '刷新当前页' : '拉取当前页' }}
              </SButton>
              <SButton v-if="activePreviewPage" size="sm" variant="outline" @click="openPreviewPageUrl(activePreviewPage)">打开原页</SButton>
              <SClipboard v-if="preview.trim()" size="sm" variant="outline" :value="preview" copy-text="复制缓存正文" copied-text="已复制正文" />
              <SClipboard v-if="screenshotPath" size="sm" variant="outline" :value="screenshotPath"
                copy-text="复制路径" copied-text="已复制路径" title="复制本地截图路径" aria-label="复制本地截图路径" />
            </div>
          </footer>
        </section>
      </div>
      <div v-if="lanhu && !localMode && catalog?.pages.length" class="inline-group loom-source-actions">
        <SButton v-if="!inline" variant="ghost" size="sm" :disabled="busy" @click="emit('close')">收起来源</SButton>
        <SButton v-if="!queue?.running && selectedPages.some(page => page.syncedAt !== undefined)" variant="outline" size="sm"
          :disabled="busy || remaining > 0" @click="pullSelected(true)">
          {{ remaining ? `刷新所选（${remaining} 分钟后）` : '刷新所选页面' }}
        </SButton>
        <SButton v-if="!queue?.running" class="loom-primary-action" size="sm"
          :disabled="busy || !selectedPages.length || selectionCooldown > 0" @click="pullSelected()">
          {{ selectionCooldown ? `${selectionCooldown} 分钟后可拉取` : `拉取所选 (${selectedPages.length})` }}
        </SButton>
      </div>
      <div v-if="!lanhu && preview" class="section-stack">
        <strong>{{ previewTitle }}</strong>
        <pre class="doc-preview" tabindex="0">{{ preview }}</pre>
      </div>
    </div>
  </component>
</template>

<style scoped>
.doc-preview { max-block-size: 22vh; overflow: auto; white-space: pre-wrap; overflow-wrap: anywhere; }
</style>
