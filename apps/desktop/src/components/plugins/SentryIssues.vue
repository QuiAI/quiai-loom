<script lang="ts">
interface SentryIssue {
  id: string;
  project: string;
  title: string;
  level?: string;
  count?: number;
  lastSeen?: string;
}
</script>

<script setup lang="ts" generic="T extends SentryIssue">
import { computed, ref, watch } from 'vue';
import { SButton, SEmpty, SInput, SSelect } from '@vean/ui';

const props = defineProps<{ issues: T[]; projects: string[]; bound: string; busy: boolean; copying: string }>();
const emit = defineEmits<{ copy: [id: string]; manual: [] }>();
const project = defineModel<string>('project', { default: '*' });
function select(value: string) {
  emit('manual');
  project.value = value;
}
const query = ref('');
const page = ref(1);
const pageSize = 8;
const projects = computed(() => [
  { label: '全部项目', value: '*' },
  ...props.projects.map(value => ({ label: value === props.bound ? value + ' · 当前仓库' : value, value })),
]);
const filtered = computed(() => {
  const term = query.value.trim().toLowerCase();
  return props.issues.filter(row => (project.value === '*' || row.project === project.value)
    && (!term || row.title.toLowerCase().includes(term) || ('#' + row.id).includes(term)));
});
const pages = computed(() => Math.ceil(filtered.value.length / pageSize));
const start = computed(() => (page.value - 1) * pageSize);
const visible = computed(() => filtered.value.slice(start.value, start.value + pageSize));
watch([project, query, () => props.issues, () => props.projects], () => {
  page.value = 1;
  if (!projects.value.some(p => p.value === project.value)) select('*');
});
const date = new Intl.DateTimeFormat('zh-CN', {
  month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
});
function lastSeen(value?: string) {
  return value && Number.isFinite(Date.parse(value)) ? date.format(new Date(value)) : '—';
}
</script>

<template>
  <div class="sentry-issues">
    <div class="filters">
      <SSelect :model-value="project" @update:model-value="value => select(String(value))" size="sm" :items="projects" :trigger-props="{ 'aria-label': '筛选异常项目' }" />
      <div class="search"><SButton v-if="bound" size="sm" variant="outline" @click="select(bound)">当前仓库 · {{ bound }}</SButton>
      <SInput v-model="query" size="sm" clearable placeholder="搜索异常标题或编号"
        :control-props="{ 'aria-label': '搜索异常标题或编号' }" /></div>
    </div>
    <template v-if="visible.length">
      <div class="columns header" aria-hidden="true">
        <span>项目</span><span>异常</span><span>发生次数</span><span>最近出现</span><span>操作</span>
      </div>
      <ul aria-label="异常列表">
        <li v-for="row in visible" :key="row.project + ':' + row.id" class="columns">
          <span class="project" :title="row.project">{{ row.project }}</span>
          <div class="summary">
            <slot name="title" :row="row" />
            <small>#{{ row.id }}</small>
          </div>
          <span class="count">{{ row.count ?? '—' }}<span class="compact"> 次</span></span>
          <span class="time" :title="row.lastSeen">{{ lastSeen(row.lastSeen) }}</span>
          <SButton type="button" size="sm" variant="ghost" color="secondary" class="copy"
            title="复制 AI 排障现场包" :aria-label="'复制 AI 排障现场包 #' + row.id"
            :disabled="busy" @click="$emit('copy', row.id)">
            {{ copying === row.id ? '准备中…' : '复制现场包' }}
          </SButton>
          <slot name="detail" :row="row" />
        </li>
      </ul>
      <div v-if="pages > 1 || filtered.length !== issues.length" class="pager">
        <span role="status">{{ start + 1 }}–{{ start + visible.length }} / {{ filtered.length }} 条</span>
        <template v-if="pages > 1">
          <SButton type="button" size="sm" variant="outline" :disabled="page === 1" @click="page--">上一页</SButton>
          <SButton type="button" size="sm" variant="outline" :disabled="page === pages" @click="page++">下一页</SButton>
        </template>
      </div>
    </template>
    <div v-else class="empty">
      <SEmpty size="sm" description="没有匹配的异常" />
      <SButton size="sm" type="button" variant="ghost" @click="select('*'); query = ''">清除筛选</SButton>
    </div>
  </div>
</template>

<style scoped>
.sentry-issues { container-type: inline-size; min-width: 0; font-size: 13px; }
.search { display: flex; gap: 8px; }
.filters { display: grid; grid-template-columns: minmax(0, 180px) minmax(0, 1fr); gap: 10px; margin-bottom: 12px; }
.filters > * { width: 100%; min-width: 0; }
ul { list-style: none; margin: 0; padding: 0; }
.columns {
  display: grid; grid-template-columns: minmax(90px, 15%) minmax(0, 1fr) 64px 105px 84px;
  align-items: center; gap: 12px; padding: 9px 10px; font-variant-numeric: tabular-nums;
}
.header { background: var(--loom-raised); border-radius: 6px; }
.header, small, .time, .pager, .count { font-size: 12px; color: var(--loom-muted); }
.header :nth-child(3), .count { text-align: center; }
.header :last-child { text-align: center; }
li + li, .pager { border-top: 1px solid var(--loom-border); }
li:is(:hover, :focus-within) { background: var(--loom-raised); }
.project { overflow: hidden; white-space: nowrap; text-overflow: ellipsis; color: var(--loom-detail); }

.copy { white-space: nowrap; }
.pager { display: flex; align-items: center; gap: 8px; padding-top: 10px; }
.pager span { margin-right: auto; }
.compact { display: none; }
.empty { display: grid; justify-items: center; gap: 6px; }
@container (max-width: 640px) {
  .header { display: none; }
  li.columns { grid-template-columns: minmax(0, 1fr) auto auto; gap: 4px 10px; padding: 10px 0; }
  .summary { grid-row: 2; grid-column: 1 / -1; }

  .project { grid-column: 1 / 3; font-size: 12px; }
  .copy { grid-row: 1; grid-column: 3; justify-self: end; }
  .count { text-align: left; }
  .time { grid-column: 2 / -1; }
  .compact { display: inline; }
}
@container (max-width: 430px) {
  .filters { grid-template-columns: minmax(0, 1fr); }
}
</style>
