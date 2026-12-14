<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { SAlert, SButton, SInput, SSelect, STag } from '@vean/ui';
import ModalLayer from '../ModalLayer.vue';
import { ActiveWalError, dsnPlaceholder, cellText, pluginData, type Preview, type Profile, type TableRef } from '../../services/pluginData';
import './dataPages.css';

const props = defineProps<{ root: string }>();
const profiles = ref<Profile[]>([]);
const active = computed(() => profiles.value[0]);
const options = computed(() => profiles.value.map(p => ({ label: p.name, value: p.name })));
const tables = ref<TableRef[]>([]);
const search = ref('');
const matches = computed(() => tables.value.filter(t =>
  (!active.value?.schema || active.value.schema === t.schema) &&
  (t.schema + '.' + t.table).toLowerCase().includes(search.value.trim().toLowerCase())));
const selected = ref<TableRef>();
const preview = ref<Preview>();
const ready = ref(false);
const editing = ref(false);
const adding = ref(false);
const busy = ref(false);
const error = ref('');
const blank = { name: '默认连接', schema: '', timeout: '10000', dsn: '' };
const draft = ref({ ...blank });
function edit(add = false) {
  error.value = '';
  editing.value = true;
  adding.value = add;
  draft.value = add ? { ...blank, name: '' } : { ...active.value, timeout: String(active.value.timeout), dsn: '' };
}
function close() {
  if (busy.value) return;
  draft.value.dsn = '';
  editing.value = false;
  error.value = '';
}
async function run(work: () => Promise<void>) {
  if (busy.value) return;
  busy.value = true;
  error.value = '';
  try { await work(); }
  catch (cause) { error.value = cause instanceof ActiveWalError ? cause.message : '无法读取数据库，请检查连接、只读权限和运行组件后重试。'; }
  finally { busy.value = false; }
}
function read<T>(input: Record<string, unknown>, timeout = 10000) {
  return pluginData<T>(props.root, 'dbhub', input, timeout + 4000);
}
function load(action: 'tables' | 'save' | 'switch' = 'tables', name?: string) {
  return run(async () => {
    if (!ready.value) {
      profiles.value = (await read<{ profiles: Profile[] }>({ action: 'settings' })).profiles;
      ready.value = true;
      if (!active.value) return;
    }
    const profile = action === 'save' ? { name: draft.value.name.trim(), schema: draft.value.schema.trim(), timeout: Number(draft.value.timeout) }
      : profiles.value.find(p => p.name === name) ?? active.value;
    if (action === 'save' && adding.value && profiles.value.some(p => p.name === profile.name)) {
      error.value = '此连接名称已存在，请换一个名称。';
      return;
    }
    if (action === 'tables') { tables.value = []; preview.value = undefined; selected.value = undefined; }
    const input = action === 'save' ? { action, ...profile, dsn: draft.value.dsn } : { action, name };
    const result = await read<{ tables: TableRef[] }>(input, profile.timeout);
    profiles.value = [profile, ...profiles.value.filter(p => p.name !== profile.name)];
    tables.value = result.tables;
    selected.value = undefined;
    preview.value = undefined;
    search.value = '';
    editing.value = false;
    draft.value.dsn = '';
  });
}
function select(item: TableRef) {
  return run(async () => {
    selected.value = item;
    preview.value = undefined;
    const result = await read<Preview>({ action: 'preview', name: active.value.name, ...item }, active.value.timeout);
    preview.value = { columns: result.columns, rows: result.rows.slice(0, 20) };
  });
}
onMounted(() => load());
</script>

<template>
  <section class="page-content data-page" aria-label="DBHub">
    <header class="data-line spread">
      <div class="data-line"><h1>DBHub</h1>
        <SSelect v-if="active" class="database-picker" size="sm" :items="options" :model-value="active.name" :disabled="busy"
          :trigger-props="{ 'aria-label': '当前连接' }" @update:model-value="name => load('switch', String(name))" />
        <STag size="sm" color="success" variant="soft">只读模式</STag>
      </div>
      <SButton v-if="active" size="sm" variant="outline" :disabled="busy" @click="edit()">连接设置</SButton>
    </header>
    <component v-if="ready && (!active || editing)" :is="active ? ModalLayer : 'div'" aria-label="数据库连接设置" @dismiss="close">
      <form class="connection-form" @submit.prevent="load('save')">
        <div class="data-line spread"><h2>{{ adding ? '添加连接' : '连接数据库' }}</h2>
          <SButton v-if="active" type="button" size="sm" variant="ghost" :disabled="busy" @click="edit(!adding)">{{ adding ? '返回当前连接' : '添加连接' }}</SButton>
        </div>
        <label>连接串
          <SInput v-model="draft.dsn" type="password" :disabled="busy" :control-props="{ 'aria-label': '连接串', autocomplete: 'off' }"
            :placeholder="active && !adding ? '留空保留原连接串' : dsnPlaceholder" />
        </label>
        <small>支持 SQLite、PostgreSQL、MySQL 和 SQL Server。请使用只读账号，每张表最多预览 20 行。</small>
        <details :open="adding">
          <summary>高级设置</summary>
          <div>
            <label>连接名称<SInput v-model="draft.name" :disabled="busy || (!!active && !adding)" :control-props="{ 'aria-label': '连接名称' }" /></label>
            <label>Schema 筛选<SInput v-model="draft.schema" :disabled="busy" placeholder="留空显示全部" :control-props="{ 'aria-label': 'Schema 筛选' }" /></label>
            <label>查询超时（毫秒）<SInput v-model="draft.timeout" type="number" :disabled="busy" :control-props="{ 'aria-label': '查询超时', min: 1, max: 120000 }" /></label>
          </div>
        </details>
        <SAlert v-if="error" role="alert" color="destructive" :description="error" />
        <div class="data-line">
          <SButton type="submit" :disabled="busy || !draft.name.trim() || ((!active || adding) && !draft.dsn.trim())">{{ busy ? '测试中…' : '测试并保存' }}</SButton>
          <SButton v-if="active" type="button" :disabled="busy" variant="ghost" @click="close">取消</SButton>
        </div>
      </form>
    </component>
    <SAlert v-if="error && !editing && (!ready || active)" role="alert" color="warning" :description="error">
      <SButton size="sm" variant="outline" @click="selected && !preview ? select(selected) : load()">重试</SButton>
    </SAlert>
    <p v-if="busy && !editing" class="status-note" role="status">正在读取数据库…</p>
    <div v-if="active" class="database-grid">
      <aside class="data-panel table-list">
        <div class="data-line spread"><h2>数据表 · {{ matches.length }}</h2><SButton size="sm" variant="ghost" :disabled="busy" @click="load()">刷新</SButton></div>
        <SInput v-model="search" size="sm" clearable placeholder="搜索数据表" :control-props="{ 'aria-label': '搜索数据表' }" />
        <small v-if="!matches.length && !busy && !error">没有匹配的数据表</small>
        <SButton v-for="item in matches" :key="JSON.stringify(item)" variant="ghost" size="sm" :disabled="busy" :aria-pressed="item === selected" @click="select(item)">
          {{ item.schema }}.{{ item.table }}
        </SButton>
      </aside>
      <div class="table-body">
        <p v-if="!selected" class="data-panel empty-data">从左侧选择数据表，查看字段结构和只读样例。</p>
        <template v-if="preview">
          <h2>{{ selected?.table }} · 字段结构</h2>
          <div class="data-panel table-scroll">
            <table aria-label="字段结构"><thead><tr><th>字段名</th><th>类型</th><th>可空</th><th>主键</th><th>注释</th></tr></thead>
              <tbody><tr v-for="c in preview.columns" :key="c.name"><td>{{ c.name }}</td><td>{{ c.type }}</td><td>{{ c.nullable ? '是' : '否' }}</td><td>{{ c.primary ? '是' : '—' }}</td><td>{{ c.comment || '—' }}</td></tr></tbody>
            </table>
          </div>
          <h2>只读样例 · {{ preview.rows.length }} / 20 行</h2>
          <div class="data-panel table-scroll">
            <table aria-label="只读样例"><thead><tr><th v-for="c in preview.columns" :key="c.name">{{ c.name }}</th></tr></thead>
              <tbody><tr v-for="(row, index) in preview.rows" :key="index"><td v-for="(value, i) in row" :key="i" :title="cellText(value)">{{ cellText(value) }}</td></tr></tbody>
            </table>
            <p v-if="!preview.rows.length" class="empty-data">这张表暂无数据。</p>
          </div>
        </template>
      </div>
    </div>
  </section>
</template>

<style scoped>
.database-grid { display: grid; grid-template-columns: minmax(160px, 24%) minmax(0, 1fr); gap: 16px; align-items: start; }
.table-list,.table-body { display: grid; gap: 12px; min-width: 0; grid-template-columns: minmax(0, 1fr); }
.table-list { padding: 12px; max-height: 64vh; overflow: auto; gap: 6px; }
.table-list > button { justify-content: start; height: auto; text-align: left; white-space: normal; overflow-wrap: anywhere; }
.table-list > button[aria-pressed=true] { background: var(--loom-raised); font-weight: 600; }
.table-scroll { overflow: auto; max-height: 44vh; }
table { border-spacing: 0; font-size: 12px; width: 100%; text-align: left; font-variant-numeric: tabular-nums; }
td,th { padding: 9px 12px; max-width: 280px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
th { position: sticky; top: 0; background: var(--loom-raised); font-weight: 500; }
td { border-top: 1px solid var(--loom-border); }
@container (max-width: 540px) { .database-grid { grid-template-columns: minmax(0, 1fr); } .table-list { max-height: 180px; } }
</style>
