<script setup lang="ts">
import CredentialLink from './CredentialLink.vue';
import { computed, onMounted, onUnmounted, ref } from 'vue';
import { SAlert, SButton, SInput, SSelect, STag } from '@vean/ui';
import ModalLayer from '../ModalLayer.vue';
import { createWorkspaceTodo, openWorkspaceSourceLink } from '../../composables/useShadowBridge';
import { issueTodo, pluginData, type Issue, type Summary } from '../../services/pluginData';
import './dataPages.css';

const props = defineProps<{ root: string }>();
const emit = defineEmits<{ created: [] }>();
const fields = [
  ['baseUrl', '根地址'], ['orgSlug', '组织标识'], ['projectSlug', '项目标识'],
  ['authToken', '只读 Token'], ['environment', '默认环境'],
] as const;
const defaults = { baseUrl: '', orgSlug: '', projectSlug: '', authToken: '', environment: '' };
const saved = ref({ ...defaults });
const draft = ref({ ...defaults });
const ready = ref(false);
const configured = ref(false);
const editing = ref(false);
const busy = ref(false);
const error = ref('');
const search = ref('');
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
const filtered = computed(() => issues.value.filter(i =>
  [i.title, i.project, '#' + i.id].join(' ').toLowerCase().includes(search.value.trim().toLowerCase())));
const levels: Record<string, string> = { fatal: '致命', error: '错误', warning: '警告', info: '信息', debug: '调试' };
function read<T>(input: Record<string, unknown>) { return pluginData<T>(props.root, 'sentry-observability', input); }
async function run(work: () => Promise<void>, message = '无法读取异常，请检查连接后重试。') {
  if (busy.value) return;
  busy.value = true;
  error.value = '';
  try { await work(); } catch { error.value = message; } finally { busy.value = false; }
}
function replace(rows: Issue[]) {
  issues.value = rows;
  summaries.value = {};
  selected.value = '';
}
async function refresh() {
  await run(async () => {
    if (!ready.value) {
      const { configured: connected, ...values } = await read<typeof defaults & { configured: boolean }>({ action: 'settings' });
      saved.value = { ...defaults, ...values };
      draft.value = { ...saved.value };
      configured.value = connected;
      environment.value = saved.value.environment;
      ready.value = true;
    }
    if (!configured.value) return;
    replace([]);
    const result = await read<{ issues: Issue[] }>({ action: 'list', environment: environment.value.trim(), period: period.value });
    appliedEnvironment.value = environment.value.trim();
    replace(result.issues);
  });
}
function save() {
  return run(async () => {
    const result = await read<{ issues: Issue[] }>({ ...draft.value, action: 'save' });
    saved.value = { ...draft.value, authToken: '' };
    draft.value.authToken = '';
    environment.value = saved.value.environment;
    period.value = '7d';
    configured.value = true;
    editing.value = false;
    keys.clear();
    created.value = [];
    appliedEnvironment.value = environment.value.trim();
    replace(result.issues);
  }, '连接未保存，请检查根地址、标识和只读 Token。更换根地址时需重新填写 Token。');
}
function close() {
  if (busy.value) return;
  draft.value = { ...saved.value };
  editing.value = false;
  error.value = '';
}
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
onMounted(refresh);
</script>

<template>
  <section class="page-content data-page" aria-label="Sentry">
    <header class="data-line spread">
      <div class="data-line"><h1>Sentry</h1><small v-if="configured">{{ saved.orgSlug }} / {{ saved.projectSlug }}</small></div>
      <SButton v-if="configured" size="sm" variant="outline" :disabled="busy" @click="error = ''; editing = true">连接设置</SButton>
    </header>
    <component :is="configured ? ModalLayer : 'div'" v-if="ready && (!configured || editing)" aria-label="Sentry 连接设置" @dismiss="close">
      <form class="connection-form" @submit.prevent="save">
        <h2>连接 Sentry</h2>
        <template v-for="[key, label] in fields" :key="key">
          <label>{{ label }}
            <SInput v-model="draft[key]" :type="key === 'authToken' ? 'password' : 'text'" :disabled="busy"
              :placeholder="key === 'authToken' && configured ? '留空保留原 Token' : key === 'baseUrl' ? 'https://sentry.io' : key === 'environment' ? '留空查看全部环境' : ''"
              :control-props="{ 'aria-label': label, autocomplete: 'off' }" />
          </label>
          <CredentialLink v-if="key === 'authToken'" plugin="sentry-observability" :field="key" />
        </template>
        <SAlert v-if="error" color="destructive" :description="error" role="alert" />
        <div class="data-line"><SButton type="submit" :disabled="busy">{{ busy ? '测试中…' : '测试并保存' }}</SButton>
          <SButton v-if="configured" type="button" variant="ghost" :disabled="busy" @click="close">取消</SButton></div>
      </form>
    </component>
    <SAlert v-if="error && !editing && (!ready || configured)" color="warning" :description="error" role="alert">
      <SButton size="sm" variant="outline" @click="refresh">重试</SButton>
    </SAlert>
    <p v-if="busy && !editing" role="status" class="status-note">正在处理…</p>
    <template v-if="configured">
      <div class="data-line spread"><h2>未解决异常 · {{ filtered.length }}</h2><small v-if="!root">选择项目后即可转成待办</small></div>
      <form class="data-line data-filters" @submit.prevent="refresh">
        <SInput v-model="environment" size="sm" :disabled="busy" clearable placeholder="全部环境" :control-props="{ 'aria-label': '环境' }" />
        <SSelect v-model="period" :items="periods" size="sm" :disabled="busy" :trigger-props="{ 'aria-label': '时间范围' }" @update:model-value="refresh" />
        <SInput v-model="search" class="search-data" size="sm" clearable placeholder="搜索标题、项目或编号" :control-props="{ 'aria-label': '搜索异常' }" />
        <SButton size="sm" variant="outline" type="submit" :disabled="busy">刷新</SButton>
      </form>
      <div class="data-panel">
        <p v-if="!filtered.length && !busy && !error" class="empty-data">没有符合条件的未解决异常。</p>
        <article v-for="row in filtered" :key="row.id">
          <div class="data-line issue">
            <STag :color="['fatal','error'].includes(row.level || '') ? 'destructive' : 'secondary'" size="sm" variant="soft">{{ levels[row.level || ''] || row.level || '未知' }}</STag>
            <div class="issue-title">
              <SButton size="sm" variant="ghost" :aria-expanded="selected === row.id" :disabled="busy" @click="toggle(row)">{{ row.title }}</SButton>
              <small>{{ row.project }} · #{{ row.id }} · {{ row.count }} 次 · 最近发生 {{ row.lastSeen ? new Date(row.lastSeen).toLocaleString('zh-CN') : '—' }}</small>
            </div>
            <SButton size="sm" variant="outline" :disabled="!root || busy || created.includes(row.id)" @click="convert(row)">{{ created.includes(row.id) ? '已转成待办' : '转成待办' }}</SButton>
          </div>
          <div v-if="selected === row.id" class="stack">
            <div class="data-line spread"><small>堆栈摘要 · {{ summaries[row.id].environment || '未标注环境' }}</small>
              <SButton v-if="row.url" size="sm" variant="ghost" @click="run(() => openWorkspaceSourceLink(row.url))">查看来源 ↗</SButton></div>
            <pre>{{ summaries[row.id].stack || '暂无堆栈信息' }}</pre>
          </div>
        </article>
      </div>
    </template>
  </section>
</template>

<style scoped>
article { padding: 14px 16px; }
article + article { border-top: 1px solid var(--loom-border); }
.issue-title { display: grid; justify-items: start; gap: 4px; flex: 1; min-width: 0; }
.issue-title button { max-width: 100%; height: auto; white-space: normal; overflow-wrap: anywhere; text-align: left; padding: 0; }
.stack { background: var(--loom-raised); padding: 12px; margin-top: 12px; border-radius: 8px; }
pre { margin-bottom: 0; font-size: 12px; white-space: pre-wrap; overflow-wrap: anywhere; }
</style>
