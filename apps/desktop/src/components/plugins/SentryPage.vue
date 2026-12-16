<script setup lang="ts">
import SentryIssues from './SentryIssues.vue';
import { createPluginMarketplaceApi } from '../../services/pluginMarketplaceApi';
import { onMounted, onUnmounted, ref } from 'vue';
import { SAlert, SButton, SInput, SSelect, STag } from '@vean/ui';
import { createWorkspaceTodo, openWorkspaceSourceLink } from '../../composables/useShadowBridge';
import { SentryReadError, issueTodo, pluginData, sentryConfig, sentryProjects, type Issue, type Summary } from '../../services/pluginData';
import './dataPages.css';

const props = defineProps<{ root: string; workspaces: { value: string; label: string }[] }>();
const emit = defineEmits<{ created: []; configure: []; copy: [value: string] }>();
const api = createPluginMarketplaceApi();
const configured = ref(false);
const ready = ref(false);
const projects = ref<string[]>([]);
const bound = ref('');
const bindingError = ref(false);
const workspace = ref('*');
const filterProject = ref('*');
async function filterWorkspace(root: string) {
  workspace.value = root;
  bindingError.value = false;
  filterProject.value = '*';
  if (root === '*') return;
  try {
    const slug = (await sentryConfig(root)).boundProject;
    if (workspace.value !== root) return;
    if (slug && projects.value.includes(slug)) filterProject.value = slug;
    else bindingError.value = true;
  } catch {
    if (workspace.value === root) bindingError.value = true;
  }
}
const copying = ref('');
const release = ref('');
const status = ref('unresolved');
const statuses = [{ value: 'unresolved', label: '未解决' }, { value: 'resolved', label: '已解决' }, { value: 'ignored', label: '已忽略' }];
const busy = ref(false);
const error = ref('');

const environment = ref('');
const appliedEnvironment = ref('');
const period = ref('7d');
const periods = [{ value: '24h', label: '近 24 小时' }, { value: '7d', label: '近 7 天' },
  { value: '14d', label: '近 14 天' }, { value: '30d', label: '近 30 天' }];
const issues = ref<Issue[]>([]);
const selected = ref('');
const summaries = ref<Record<string, Summary>>({});
const created = ref<string[]>([]);
const keys = new Map<string, string>();
let alive = true;
onUnmounted(() => { alive = false; });
const levels: Record<string, string> = { fatal: '致命', error: '错误', warning: '警告', info: '信息', debug: '调试' };
function read<T>(input: Record<string, unknown>) { return pluginData<T>('', 'sentry-observability', input); }
async function run(work: () => Promise<void>, message = '无法读取异常，请检查连接后重试。') {
  if (busy.value) return;
  busy.value = true;
  error.value = '';
  try { await work(); } catch (e) { error.value = e instanceof SentryReadError ? e.message : message; } finally { busy.value = false; }
}
function replace(rows: Issue[]) {
  issues.value = rows;
  summaries.value = {};
  selected.value = '';
}
async function refresh() {
  await run(async () => {
    replace([]);
    const settings = await read<{ configured: boolean; projectSlug?: string; environment?: string }>({ action: 'settings' });
    configured.value = settings.configured;
    projects.value = sentryProjects(settings.projectSlug ?? '');
    if (!ready.value) environment.value = settings.environment ?? '';
    ready.value = true;
    if (!configured.value) return;
    appliedEnvironment.value = environment.value.trim();
    const result = await read<{ issues: Issue[] }>({ action: 'list', status: status.value,
      environment: appliedEnvironment.value, period: period.value });
    replace(result.issues);
  }, '无法加载全局异常，请在全局配置中检查启用状态并重新体检。');
}
async function copy(issueId: string) {
  await run(async () => {
    copying.value = issueId;
    try {
      const packet = await api.sentry('', 'sentry_get_crash_packet', { issueId });
      if (!packet.markdown) throw new Error();
      if (alive) emit('copy', packet.markdown);
    } finally { copying.value = ''; }
  }, '无法获取现场包，请检查事件读取权限。');
}
async function regression() {
  await run(async () => {
    const result = await api.sentry('', 'sentry_release_regressions', { release: release.value.trim() });
    regressions.value = result.issues ?? [];
  }, '发版回归检查失败，请检查版本与连接。');
}
const regressions = ref<Pick<Issue, 'id' | 'project' | 'title'>[]>();
async function summary(row: Issue) {
  return summaries.value[row.id] ??= await read<Summary>({ action: 'issue', issueId: row.id, environment: appliedEnvironment.value });
}
function toggle(row: Issue) {
  if (selected.value === row.id) { selected.value = ''; return; }
  void run(async () => { await summary(row); selected.value = row.id; });
}
function convert(row: Issue) {
  const root = props.root;
  if (!root || created.value.includes(row.id)) return;
  void run(async () => {
    const detail = await summary(row);
    if (!alive || root !== props.root) return;
    if (!keys.has(row.id)) keys.set(row.id, crypto.randomUUID().replaceAll('-', ''));
    await createWorkspaceTodo(root, issueTodo(row, detail, keys.get(row.id)!));
    created.value.push(row.id);
    emit('created');
  }, '未能确认待办创建结果，请检查连接后重试。');
}
onMounted(() => {
  void refresh();
  if (props.root) void sentryConfig(props.root).then(config => {
    bound.value = config.boundProject ?? '';
  }).catch(() => { bound.value = ''; });
});
</script>

<template>
  <section class="page-content data-page" aria-label="Sentry">
    <header class="data-line spread">
      <div class="data-line"><h1>Sentry</h1><small>全局 · {{ projects.length }} 个项目</small></div>
      <SButton size="sm" variant="outline" @click="emit('configure')">全局配置</SButton>
    </header>
    <SAlert v-if="error" color="warning" :description="error" role="alert">
      <SButton size="sm" variant="outline" @click="refresh">重试</SButton>
    </SAlert>
    <SAlert v-if="ready && !configured" description="请先在全局配置中填写服务地址、组织、项目和只读 Token。" />
    <small v-if="bindingError">该仓库未绑定有效项目或读取失败，当前显示全部项目。请在工作区检查绑定。</small>
    <small v-else-if="bound && !projects.includes(bound) && ready">绑定项目已移除，请在工作区重新选择。</small>
    <p v-if="busy" role="status" class="status-note">正在处理…</p>
    <template v-if="configured">
      <form class="data-line data-filters sentry-filters" @submit.prevent="refresh">
        <SSelect v-if="workspaces.length" :model-value="workspace" size="sm" :disabled="busy"
          :items="[{ value: '*', label: '全部工作区' }, ...workspaces]" :trigger-props="{ 'aria-label': '筛选工作区' }"
          @update:model-value="value => filterWorkspace(String(value))" />
        <SSelect v-model="status" :items="statuses" size="sm" :disabled="busy" :trigger-props="{ 'aria-label': '异常状态' }" @update:model-value="refresh" />
        <SSelect v-model="period" :items="periods" size="sm" :disabled="busy" :trigger-props="{ 'aria-label': '时间范围' }" @update:model-value="refresh" />
        <SInput v-model="environment" size="sm" :disabled="busy" clearable placeholder="全部环境" :control-props="{ 'aria-label': '环境' }" />
        <SButton size="sm" variant="outline" type="submit" :disabled="busy">刷新</SButton>
      </form>
      <SentryIssues v-if="!error || issues.length" v-model:project="filterProject" @manual="workspace = '*'; bindingError = false" :issues="issues" :projects="projects" :bound="projects.includes(bound) ? bound : ''" :busy="busy" :copying="copying" @copy="copy">
        <template #title="{ row }">
          <SButton size="sm" class="title" variant="ghost" :aria-expanded="selected === row.id" :disabled="busy" @click="toggle(row)">{{ row.title }}</SButton>
          <STag size="sm" variant="soft">{{ levels[row.level || ''] || row.level || '未知' }}</STag>
        </template>
        <template #detail="{ row }">
          <div v-if="selected === row.id" class="stack">
            <SButton size="sm" variant="outline" :disabled="!root || busy || created.includes(row.id)" @click="convert(row)">{{ !root ? '选择仓库后可转待办' : created.includes(row.id) ? '已转成待办' : '转成待办' }}</SButton>
            <div class="data-line spread"><small>堆栈摘要 · {{ summaries[row.id].environment || '未标注环境' }}</small>
              <SButton v-if="row.url" size="sm" variant="ghost" @click="run(() => openWorkspaceSourceLink(row.url))">查看来源 ↗</SButton></div>
            <pre>{{ summaries[row.id].stack || '暂无堆栈信息' }}</pre>
          </div>
        </template>
      </SentryIssues>
      <details>
        <summary>发版回归检查</summary>
        <form class="data-line" @submit.prevent="regression">
          <SInput v-model="release" size="sm" placeholder="Release 版本" :disabled="busy" @update:model-value="regressions = undefined" />
          <SButton size="sm" type="submit" :disabled="busy || !release.trim()">检查回归</SButton>
        </form>
        <SentryIssues v-if="regressions" :issues="regressions" :projects="projects" bound="" :busy="busy" :copying="copying" @copy="copy">
          <template #title="{ row }">{{ row.title }}</template>
        </SentryIssues>
      </details>
    </template>
  </section>
</template>

<style scoped>
.sentry-filters { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)) minmax(0, 1.35fr) auto; }
.sentry-filters > * { min-width: 0; width: 100%; }
.sentry-filters > button[type="submit"] { grid-column: -2; }
@container (max-width: 660px) {
  .sentry-filters { grid-template-columns: repeat(2, minmax(0, 1fr)) auto; }
  .sentry-filters > :nth-last-child(2) { grid-column: 1 / -2; }
}
.title { display: block; max-width: 100%; height: auto; white-space: normal; overflow-wrap: anywhere; text-align: left; padding: 0; }
summary { cursor: pointer; font-size: 14px; }
details form { margin: 12px 0; }
.stack { grid-column: 1 / -1; min-width: 0; background: var(--loom-raised); padding: 12px; margin-top: 12px; border-radius: 8px; }
pre { margin-bottom: 0; font-size: 12px; white-space: pre-wrap; overflow-wrap: anywhere; }
</style>
