<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { SAlert, SButton, SCard, SCheckbox, SEmpty, SIcon, SPopover } from '@vean/ui';
import type { DaemonHealthResult, GetDiagnosticsResult, TelemetrySnapshot } from '@shadow/protocol';
import { lanhuLocalOnly, lanhuStorageError, marketState } from '../modules/pluginMarketplace';
import { metaFor } from '../modules/pluginCatalogMeta';
import type { PluginEntry } from '../services/pluginMarketplaceApi';
import { isTauriRuntime, manageLanhuCatalog, type FeishuSessionState, type WorkspaceSourceItem } from '../composables/useShadowBridge';
import type { SafetySnapshotEntry, StartupSelfCheckResult } from '../composables/useShadowBridge';
import { callerDisplayName, formatTime } from '../modules/telemetry-display';
import { scopedTodoKey } from './todoScope';
import type { ScopedTodo } from './WorkspaceTodoList.vue';
import { navigationIcon } from './navigationIcons';
import { marketProblem } from './plugins/pluginHealth';
import { plainText } from '../modules/desktopFeedback';
import { pluginIcon } from './plugins/pluginIcons';

const props = defineProps<{
  project: string;
  workspace?: string;
  diagnosticNotice: string;
  checkError: string;
  health: DaemonHealthResult | null;
  diagnostics: GetDiagnosticsResult | null;
  telemetry: TelemetrySnapshot | null;
  checks: StartupSelfCheckResult | null;
  todos: ScopedTodo[];
  todoReadError?: string;
  snapshots: SafetySnapshotEntry[];
  plugins: PluginEntry[];
  root: string;
  sources: WorkspaceSourceItem[];
  feishuSession: FeishuSessionState;
  portCount?: number;
  aiLabel: string;
  aiBusy: boolean;
  aiSummary: string;
  pluginBusy: boolean;
  isGit: boolean;
  snapshotReady: boolean;
  connecting: boolean;
}>();
const emit = defineEmits<{
  navigate: [tab: string];
  preset: []; detail: [id: string];
  pick: [];
  connect: [];
  recheck: [];
  snapshot: [];
  scan: []; clients: []; recover: [id: string];
  toggleTodo: [todo: ScopedTodo];
  addTodo: [];
}>();

const pending = computed(() => props.todos.filter(todo => todo.status !== 'done'));
const visibleTodos = computed(() => [...pending.value, ...props.todos.filter(todo => todo.status === 'done')].slice(0, 5));
const activity = computed(() => {
  const callers = new Set<string>();
  return props.telemetry?.recentEvents.filter(event => {
    if (callers.has(event.caller)) return false;
    callers.add(event.caller);
    return true;
  }).slice(0, 4) ?? [];
});
const enabled = computed(() => props.plugins.filter(p => p.enabled));
const pluginStates = computed(() => enabled.value.map(plugin => {
  const meta = metaFor(plugin.id);
  const state = marketState(plugin);
  const issue = 'kind' in state ? state.kind : undefined;
  return {
    problem: marketProblem(plugin), id: plugin.id, label: meta?.label ?? plugin.name, state, issue,
    page: issue === 'doctor' && plugin.id === 'ai-harness' ? meta?.page
      : (issue && !lanhuLocalOnly(plugin)) || lanhuStorageError(plugin) ? undefined : meta?.page,
    action: meta?.primaryAction,
  };
}));
const tools = computed(() => pluginStates.value.flatMap(card => card.page ? [{ ...card, page: card.page }] : []));
const issues = computed(() => pluginStates.value.filter(card => card.state.attention));
const projectLabel = computed(() => props.workspace && props.workspace !== props.project
  ? props.workspace + ' / ' + props.project : props.project);
const feishuCount = computed(() => props.sources.filter(s => s.kind === 'feishu-table').length);
const lanhuSources = computed(() => props.sources.filter(s => s.kind === 'lanhu'));
const lanhu = ref<{ pages: number; failed: number }>();
watch([() => props.root, lanhuSources, () => tools.value.some(c => c.id === 'lanhu-design')], async ([root, sources, on], _, cleanup) => {
  let current = true;
  cleanup(() => { current = false; });
  lanhu.value = undefined;
  if (!on || !root || !isTauriRuntime()) return;
  try {
    const catalogs = await Promise.all(sources.map(s => manageLanhuCatalog(root, s.alias, 'get')));
    if (current) lanhu.value = {
      pages: catalogs.reduce((n, c) => n + (c.catalog?.pages.filter(p => p.syncedAt).length ?? 0), 0),
      failed: catalogs.reduce((n, c) => n + (c.catalog?.failedPages ?? c.queue?.failedPages ?? []).length, 0),
    };
  } catch { /* The source workspace exposes the read error and retry controls. */ }
}, { immediate: true });
const diagnosticSummary = computed(() => props.health && !props.diagnosticNotice ? props.diagnostics?.summary : undefined);
const diagnosticErrors = computed(() => tools.value.some(tool => tool.id === 'frontend-diagnostics')
  ? diagnosticSummary.value?.errorCount : undefined);
interface Widget {
  summary: string;
  timeline?: { key: string; label: string; detail?: string }[];
}
const widgets = computed<Record<string, Widget>>(() => ({
  'quiteer-plugin-feishu-tables': {
    summary: [props.feishuSession.error ? '绑定状态读取失败' : props.feishuSession.loggedIn
      ? (props.feishuSession.userName || '已绑定') : '未绑定账号', feishuCount.value + ' 个资料源'].join(' · '),
  },
  'lanhu-design': {
    summary: lanhuSources.value.length
      ? lanhuSources.value.length + ' 个资料源 · 已同步 ' + (lanhu.value?.pages ?? '—') + ' 页 · 待重试 ' + (lanhu.value?.failed ?? '—') + ' 页'
      : '暂无资料源',
  },
  'frontend-diagnostics': {
    summary: diagnosticSummary.value
      ? diagnosticSummary.value.errorCount + ' 个错误 · ' + diagnosticSummary.value.warningCount + ' 个警告'
      : props.diagnosticNotice || '尚无诊断结果',
  },
  'port-radar': {
    summary: props.portCount === undefined ? '尚未读取监听端口' : props.portCount + ' 个监听端口',
  },
  'git-safety': {
    summary: props.snapshots.length ? props.snapshots.length + ' 个安全快照' : props.isGit ? '暂无安全快照' : '未检测到工作树',
    timeline: props.snapshots.slice(0,5).map(snap => {
      const {label, date} = snapshotDate(snap.label);
      return { key:snap.refName, label, detail:[date, snap.sha].filter(Boolean).join(' · ') };
    }),
  },
  'ai-harness': {
    summary: props.aiLabel ? props.aiSummary : '请在桌面应用中检查接入',
    timeline: activity.value.map(event => ({ key:event.id, label:callerDisplayName(event.caller), detail:formatTime(event.timestamp) })),
  },
}));
const environment = computed(() => [
  ...(props.checks?.items ?? []).filter(item => item.id !== 'runners' || enabled.value.some(p => p.mode === 'external-cli' || p.mode === 'mcp-bridge')),
  ...enabled.value.flatMap(p => p.doctor.map(check => ({ id: p.id + '/' + check.id, label: p.name + ' · ' + check.label,
    ok: check.status === 'pass', detail: check.message ?? check.version ?? check.label }))),
]);
const needsAttention = computed(() => environment.value.filter(item => !item.ok).length);

function snapshotDate(label: string) {
  const match = /^(\d{10})-(.+)$/.exec(label);
  if (!match) return { label };
  return { label: match[2], date: new Date(Number(match[1]) * 1000).toLocaleString('zh-CN') };
}
</script>

<template>
  <section class="page-content overview-page">
    <header class="workspace-heading">
      <div class="project">
        <h1 class="page-title">工作台</h1>
        <p v-if="project" class="project-context">
          <span class="project-name" :title="root">{{ projectLabel }}</span>
          <span class="connection" :class="{ online: health && !connecting }">
            {{ connecting ? '正在连接' : health ? '本地服务已连接' : '未连接本地服务' }}
          </span>
        </p>
        <p v-else class="project-context">打开项目目录，查看待办和工具状态。</p>
      </div>
      <div class="header-actions">
        <SButton v-if="!project" color="primary" size="sm" @click="emit('pick')">打开项目目录</SButton>
        <template v-else>
          <SButton v-if="!health" size="sm" variant="outline" color="secondary" :disabled="connecting" @click="emit('connect')">
            <SIcon :icon="pluginIcon('lucide:plug')" aria-hidden="true" /> 重新连接
          </SButton>
          <SButton color="primary" size="sm" @click="emit('addTodo')">
            <SIcon :icon="pluginIcon('lucide:plus')" aria-hidden="true" /> 新建待办
          </SButton>
        </template>
      </div>
    </header>

    <div class="workbench">
      <div class="priorities">
        <SCard class="panel" :scrollable="false">
          <template #header>
            <h2 class="panel-title">待办队列
              <span v-if="project && !todoReadError" class="meta">{{ pending.length }} 项未完成</span>
            </h2>
            <SButton size="sm" variant="ghost" color="secondary" @click="emit('navigate', 'todos')">管理待办</SButton>
          </template>
          <SAlert v-if="todoReadError" role="alert" color="warning" variant="soft" :description="todoReadError" />
          <ul v-if="visibleTodos.length" class="rows">
            <li v-for="todo in visibleTodos" :key="scopedTodoKey(todo)" class="row task">
              <SCheckbox :model-value="todo.status === 'done'" shape="rounded" class="task-control"
                :control-props="{ 'aria-label': todo.title + ' 已完成' }" @update:model-value="emit('toggleTodo', todo)">
                <span class="task-title" :class="{ completed: todo.status === 'done' }" :title="todo.title">{{ todo.title }}</span>
              </SCheckbox>
              <span class="meta" :title="todo.projectRoot">{{ todo.workspace }}</span>
              <span v-if="todo.status !== 'done' && todo.priority === 'high'" class="task-priority">高优先级</span>
              <span v-if="todo.status === 'in-progress'" class="meta">进行中</span>
            </li>
          </ul>
          <SEmpty v-else-if="!todoReadError" size="sm" class="empty" :icon="pluginIcon('lucide:circle-check')"
            :description="project ? '暂无待办' : '打开项目后查看待办'" />
        </SCard>

        <SCard v-if="issues.length || diagnosticErrors" class="panel" :scrollable="false">
          <template #header>
            <h2 class="panel-title"><SIcon class="attention" :icon="pluginIcon('lucide:circle-alert')" aria-hidden="true" /> 需要关注</h2>
          </template>
          <ul class="rows">
            <li v-for="card in issues" :key="card.id" class="row">
              <div class="row-label">
                <h3 class="item-title">{{ card.label }} · {{ card.state.label }}</h3>
                <p class="detail">{{ card.problem || card.state.label }}</p>
              </div>
              <SButton v-if="card.issue === 'isolated'" size="sm" :disabled="pluginBusy" @click="emit('recover', card.id)">一键恢复</SButton>
              <SButton v-else size="sm" variant="outline" color="secondary" :aria-label="'查看' + card.label + '插件详情'" @click="emit('detail', card.id)">
                {{ card.issue === 'doctor' ? '前往体检' : '查看详情' }}
              </SButton>
            </li>
            <li v-if="diagnosticErrors" class="row">
              <span class="row-label">代码诊断发现 {{ diagnosticErrors }} 个错误</span>
              <SButton size="sm" variant="outline" color="secondary" @click="emit('navigate', 'toolchain')">查看错误</SButton>
            </li>
          </ul>
        </SCard>

        <SAlert v-if="checkError" color="warning" variant="soft" role="alert" title="运行环境自检失败" description="无法读取本机运行环境，请重新自检。">
          <SButton variant="outline" size="sm" @click="emit('recheck')">重新自检</SButton>
        </SAlert>
        <details v-if="checkError"><summary>查看技术详情</summary>{{ checkError }}</details>
        <details v-if="environment.length || !checkError" class="environment">
          <summary class="environment-heading">
            运行环境
            <span v-if="environment.length" class="meta">{{ environment.length - needsAttention }}/{{ environment.length }} 项通过</span>
            <span v-else class="meta">尚无自检结果</span>
            <span v-if="needsAttention" class="attention">{{ needsAttention }} 项需处理</span>
          </summary>
          <ul v-if="environment.length" class="rows">
            <li v-for="item in environment" :key="item.id" class="row">
              <span class="row-label">{{ item.id === 'cli' ? '本地服务组件' : item.id === 'toolchain' ? '代码检查组件' : item.id === 'cache' ? '本机存储' : plainText(item.label) }}</span>
              <SPopover placement="bottom-end">
                <template #trigger>
                  <SButton variant="ghost" size="sm" :aria-label="item.label + '自检详情'">{{ item.ok ? '通过' : '需处理' }}</SButton>
                </template>
                <span class="check-detail">{{ plainText(item.detail) }}</span>
              </SPopover>
            </li>
          </ul>
          <SButton v-if="!checkError" size="sm" variant="outline" @click="emit('recheck')">重新自检</SButton>
        </details>
      </div>

      <SCard class="panel tools" :scrollable="false">
        <template #header>
          <h2 class="panel-title">项目工具
            <span v-if="plugins.length" class="meta" aria-label="工作区指标">已启用 <span>{{ enabled.length }} / {{ plugins.length }}</span></span>
          </h2>
          <SButton size="sm" variant="ghost" color="secondary" @click="emit('navigate', 'plugins-hub')">管理插件</SButton>
        </template>
        <ul v-if="tools.length" class="rows">
          <li v-for="card in tools" :key="card.id" class="tool">
            <div class="tool-main">
              <SIcon class="tool-icon" :icon="navigationIcon(card.page)" aria-hidden="true" />
              <div class="row-label">
                <h3 class="item-title">{{ card.label }}</h3>
                <p v-if="widgets[card.id]" class="detail">{{ widgets[card.id].summary }}</p>
              </div>
              <div class="tool-actions">
                <SButton v-if="card.id === 'ai-harness' && aiLabel" size="sm" :disabled="aiBusy" @click="emit('clients')">{{ aiLabel }}</SButton>
                <SButton v-if="card.id === 'git-safety'" size="sm" variant="outline" color="secondary" :disabled="!isGit || !snapshotReady" @click="emit('snapshot')">创建快照</SButton>
                <SButton v-if="card.id === 'frontend-diagnostics' && health" size="sm" variant="outline" color="secondary" :disabled="connecting" @click="emit('scan')">{{ diagnosticNotice ? '立即扫描' : '重新诊断' }}</SButton>
                <SButton size="sm" variant="ghost" color="secondary" :aria-label="card.action" :title="card.action" @click="emit('navigate', card.page)">
                  <SIcon :icon="navigationIcon('next')" aria-hidden="true" />
                </SButton>
              </div>
            </div>
            <details v-if="widgets[card.id]?.timeline?.length" class="history">
              <summary>{{ card.id === 'git-safety' ? '最近快照' : '最近调用' }}</summary>
              <ol class="rows">
                <li v-for="item in widgets[card.id].timeline" :key="item.key" class="event">
                  <span>{{ item.id === 'cli' ? '本地服务组件' : item.id === 'toolchain' ? '代码检查组件' : item.id === 'cache' ? '本机存储' : plainText(item.label) }}</span><span class="meta">{{ plainText(item.detail) }}</span>
                </li>
              </ol>
            </details>
          </li>
        </ul>
        <SEmpty v-else-if="!enabled.length" size="sm" class="empty"
          :description="plugins.length ? '尚未启用插件' : project ? '尚未读取插件状态' : '可先选择常用工具'">
          <SButton size="sm" variant="outline" color="secondary" @click="emit('preset')">选择岗位预设</SButton>
        </SEmpty>
        <SEmpty v-else size="sm" class="empty" description="在插件管理中查看已启用的插件" />
      </SCard>
    </div>
  </section>
</template>

<style scoped>
.overview-page {
  container: workspace / inline-size;
  color: var(--loom-fg);
  font-size: 14px;
  line-height: 1.5;
}
.workspace-heading, .header-actions, .project-context, .panel-title, .row, .tool-main, .tool-actions, .event {
  display: flex;
  align-items: center;
  gap: 10px;
}
.workspace-heading, .event { justify-content: space-between; }
.workspace-heading, .header-actions, .panel-title, .event { flex-wrap: wrap; }
.project { min-inline-size: 0; flex: 1 1 240px; }
.page-title { margin: 0; font-size: 24px; line-height: 1.3; font-weight: 600; letter-spacing: -.02em; }
.project-context { margin: 6px 0 0; color: var(--loom-muted); font-size: 13px; gap: 14px; }
.project-name { overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
.connection { display: inline-flex; align-items: center; gap: 6px; flex: none; }
.connection::before { content: ''; inline-size: 6px; block-size: 6px; border-radius: 50%; background: currentColor; }
.online { color: var(--loom-success); }
.workbench, .priorities { display: grid; align-items: start; gap: 16px; min-inline-size: 0; }
.workbench { grid-template-columns: minmax(0, 1.35fr) minmax(350px, 1fr); gap: 20px; }
.priorities { grid-template-columns: minmax(0, 1fr); }
.overview-page .panel {
  min-inline-size: 0;
  color: var(--loom-fg);
  background: var(--loom-surface);
  border-color: var(--loom-border);
  border-radius: 10px;
  box-shadow: none;
}
.panel-title, .item-title { margin: 0; color: inherit; font-size: 15px; font-weight: 600; line-height: 1.5; }
.item-title { font-size: 14px; font-weight: 500; }
.meta, .detail, .attention, .task-priority { font-size: 12px; font-weight: 400; color: var(--loom-muted); }
.detail { margin: 3px 0 0; line-height: 1.5; }
.attention, .task-priority { color: var(--loom-warning); font-weight: 550; }
.panel-title .attention { font-size: 17px; }
.rows { list-style: none; margin: 0; padding: 0; }
.row, .tool { min-block-size: 42px; padding-block: 8px; }
.row + .row, .tool + .tool { border-block-start: 1px solid var(--loom-border); }
.row-label, .task-control { flex: 1; min-inline-size: 0; overflow-wrap: anywhere; }
.task-control { gap: 10px; }
.task-control :deep(label) { min-inline-size: 0; cursor: pointer; }
.task-title {
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
  font-size: 14px;
  line-height: 1.5;
}
.completed { color: var(--loom-muted); text-decoration: line-through; }
.empty { border: 0; min-block-size: 108px; }
.tool { padding-block: 12px; }
.tool:first-child { padding-block-start: 2px; }
.tool:last-child { padding-block-end: 4px; }
.tool-icon { flex: none; font-size: 18px; color: var(--loom-muted); }
.tool-actions { gap: 4px; }
.history { margin: 5px 0 0 28px; font-size: 12px; color: var(--loom-muted); }
.history summary, .environment-heading { cursor: pointer; }
.event { padding-block-start: 6px; gap: 2px 10px; overflow-wrap: anywhere; }
.event > :first-child { color: var(--loom-fg); }
.environment { font-size: 13px; }
.environment-heading { padding: 8px 0; font-size: 14px; font-weight: 500; }
.environment-heading span { margin-inline-start: 8px; }
.environment .rows { margin-block-end: 10px; }
.check-detail { display: block; max-inline-size: min(340px, 70vw); overflow-wrap: anywhere; }

@container workspace (max-width: 740px) {
  .workbench { grid-template-columns: minmax(0, 1fr); }
}
@container workspace (max-width: 365px) {
  .tool-main { flex-wrap: wrap; }
  .tool-actions { margin-inline-start: auto; }
  .row-label { flex-basis: 120px; }
  .project-context { flex-wrap: wrap; gap: 4px 12px; }
}
</style>
