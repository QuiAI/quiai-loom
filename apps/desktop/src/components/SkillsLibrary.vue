<script setup lang="ts">
import { computed, onBeforeUnmount, shallowRef, watch } from 'vue';
import { SAlert, SButton, SEmpty, SInput, SSegment, SSelect, SSwitch, STag } from '@vean/ui';
import type { ConfirmationRequest } from './ConfirmActionDialog.vue';
import {
  filterSkills, installSkill, installTarget, readSkillCatalog, readSkills, removeSkill, skillAccess, skillOrigin,
  setSkillEnabled, skillJobs, skillJobKey, type CatalogItem, type InstalledSkill, type SkillScope,
} from '../services/skillsLibrary';

const props = defineProps<{ projectRoot: string; embedded?: boolean }>();
const emit = defineEmits<{ requestConfirm: [request: ConfirmationRequest]; notify: [message: string] }>();
const entries = shallowRef<InstalledSkill[]>([]);
const scope = shallowRef<SkillScope>('global');
const query = shallowRef('');
const client = shallowRef('all');
const catalog = shallowRef(false);
const loading = shallowRef(false);
const error = shallowRef('');
const busy = loading;
const jobKey = (name: string) => skillJobKey(props.projectRoot, scope.value, name);
const job = (name: string) => skillJobs.get(jobKey(name));
const targetName = (item: CatalogItem) => item.skill.skillFlag ?? item.skill.id;
const scoped = computed(() => entries.value.filter(row => row.scope === scope.value));
const clients = computed(() => [
  { label: '全部客户端', value: 'all' },
  ...Array.from(new Set(scoped.value.map(row => row.client)), value => ({ label: value, value })),
]);
const matches = computed(() => filterSkills(scoped.value, scope.value, client.value === 'all' ? '' : client.value, query.value));
const catalogItems = shallowRef<CatalogItem[]>([]);
const emptyScope = computed(() => !catalog.value && !loading.value && !error.value && !scoped.value.length);
const displayName = (name: string) => /^(quiteer-shadow|Quiteer Shadow 工作流)$/i.test(name) ? 'Quiteer Loom 工作流' : name;
const displaySource = (source: string) => source === 'builtin:quiteer-shadow' ? 'Quiteer Loom 内置' : source;
const peak = computed(() => matches.value.reduce((max, row) => Math.max(max, row.triggerTokens), 0));
const scopeName = computed(() => scope.value === 'project' ? '项目影子目录' : '全局');
let revision = 0;
let disposed = false;

function managedCopies(item: CatalogItem) {
  return scoped.value.filter(row => row.origin !== 'repository' &&
    row.name === targetName(item) && item.installed.includes(row.client));
}

async function refresh() {
  const current = ++revision;
  loading.value = true;
  error.value = '';
  catalogItems.value = [];
  try {
    if (catalog.value) {
      const [items, rows] = await Promise.all([
        readSkillCatalog(props.projectRoot, scope.value), readSkills(props.projectRoot),
      ]);
      if (current !== revision) return;
      entries.value = rows;
      catalogItems.value = items;
      return;
    }
    const rows = await readSkills(props.projectRoot);
    if (current !== revision) return;
    entries.value = rows;
    if (!clients.value.some(item => item.value === client.value)) client.value = 'all';
    if (!scoped.value.length) {
      const items = await readSkillCatalog(props.projectRoot, scope.value);
      if (current === revision) catalogItems.value = items;
    }
  } catch (reason) {
    if (current !== revision) return;
    entries.value = [];
    error.value = String(reason);
  } finally {
    if (current === revision) loading.value = false;
  }
}

function resetFilters() {
  query.value = '';
  client.value = 'all';
}

function toggleCatalog() {
  catalog.value = !catalog.value;
  void refresh();
}

watch(scope, () => {
  resetFilters();
  void refresh();
});
watch(() => props.projectRoot, root => {
  if (!root) scope.value = 'global';
  resetFilters();
  entries.value = [];
  catalog.value = false;
  void refresh();
}, { immediate: true, flush: 'sync' });
onBeforeUnmount(() => { disposed = true; revision++; });
watch(() => [...skillJobs.keys()], (next, prev) => {
  if (prev.some(key => !next.includes(key))) void refresh();
}, { flush: 'sync' });

function confirmAction(description: Omit<ConfirmationRequest, 'onConfirm'>, key: string,
  run: (root: string) => Promise<string>) {
  const root = props.projectRoot;
  const id = jobKey(key);
  const selected = scope.value;
  emit('requestConfirm', {
    ...description,
    async onConfirm() {
      if (disposed || root !== props.projectRoot || scope.value !== selected || skillJobs.has(id)) return;
      skillJobs.set(id, description.danger ? '卸载中…' : '安装中…');
      try {
        const message = await run(root);
        if (!disposed) emit('notify', message);
      } catch (reason) {
        if (!disposed) emit('notify', String(reason));
      } finally {
        skillJobs.delete(id);
      }
    },
  });
}

function install(item: CatalogItem) {
  if (!item.action || busy.value || !catalogItems.value.includes(item)) return;
  const { skill, action } = item;
  const target = scope.value;
  const source = skill.source.startsWith('builtin:') ? '使用内置文件。' : '将联网下载 ' + skill.source + '。';
  confirmAction({
    title: action + '「' + skill.name + '」到' + scopeName.value + '？',
    message: source + '目标为 ' + installTarget(item, target) + '。已有同名目录会跳过，项目文件保持不变。',
    confirmLabel: '确认' + action,
  }, targetName(item), async root => {
    const result = await installSkill(root, skill, target);
    return skill.name + ' 已安装 ' + result.paths.length + ' 份' + (result.skipped.length ? '，跳过 ' + result.skipped.length + ' 个同名位置' : '');
  });
}

async function toggleSkill(row: InstalledSkill) {
  const key = jobKey(row.name);
  if (skillJobs.has(key) || loading.value) return;
  const enabled = row.enabled === false;
  skillJobs.set(key, enabled ? '启用中…' : '停用中…');
  try {
    await setSkillEnabled(props.projectRoot, row, enabled);
    if (!disposed) emit('notify', row.client + ' · ' + displayName(row.name) + (enabled ? ' 已启用' : ' 已停用'));
  } catch (reason) {
    if (!disposed) emit('notify', String(reason));
  } finally {
    skillJobs.delete(key);
  }
}

function remove(row: InstalledSkill) {
  confirmAction({
    title: '卸载「' + displayName(row.name) + '」？',
    message: skillOrigin(row) + ' · ' + row.client + '。将 ' + row.path + ' 移至 Loom 备份目录。' +
      (row.link ? '仅移走链接，保留源文件。' : '保留其他同名副本。'),
    danger: true, confirmLabel: '确认卸载',
  }, row.name, async root => {
    await removeSkill(root, row);
    return '已移除并备份 ' + displayName(row.name) + ' · ' + row.client;
  });
}
</script>

<template>
  <section class="page-content skills-library" aria-label="技能库" :aria-busy="busy">
    <header class="loom-page-heading skills-bar">
      <h2 v-if="embedded">技能库</h2>
      <h1 v-else>技能库</h1>
      <div class="skills-actions">
        <SButton size="sm" color="secondary" variant="outline" :disabled="busy" @click="refresh">
          {{ loading ? '刷新中…' : '刷新' }}
        </SButton>
        <SButton size="sm" :aria-expanded="catalog" :disabled="busy" @click="toggleCatalog">
          {{ catalog ? '返回已安装' : '精选安装' }}
        </SButton>
      </div>
    </header>
    <div class="skills-bar">
      <SSegment v-model="scope" size="sm" :list-props="{ 'aria-label': '技能范围' }"
        :items="[{ value: 'global', label: '全局技能', disabled: busy }, { value: 'project', label: '项目技能', disabled: busy || !projectRoot }]" />
      <div v-if="!catalog" class="skill-filters">
        <SSelect v-model="client" size="sm" :items="clients" :trigger-props="{ 'aria-label': '筛选客户端' }" />
        <SInput v-model="query" class="skill-query" size="sm" clearable placeholder="搜索名称、来源或路径"
          :control-props="{ 'aria-label': '搜索已安装技能' }" />
      </div>
    </div>
    <SAlert v-if="error" size="sm" color="destructive" title="技能操作未完成" :description="error" role="alert" />
    <p v-if="!projectRoot" class="skills-note">可直接管理全局技能。选择项目后可查看项目技能。</p>
    <p v-else-if="scope === 'project'" class="skills-note">
      项目目录只读。精选安装仅写入此项目的影子目录，客户端在原项目中不会自动加载这些副本。
    </p>
    <div v-if="emptyScope" class="skills-empty">
      <h2>已安装 · 0</h2>
      <p>当前范围尚未安装技能，可从下方精选技能开始。</p>
    </div>
    <template v-if="catalog || emptyScope">
      <p v-if="loading" role="status">正在检查安装位置…</p>
      <div v-else-if="catalogItems.length" class="skills-meta">
        <h2>精选技能 · {{ scopeName }}</h2>
        <span>{{ catalogItems.length }} 项 · 已有副本不会被覆盖</span>
      </div>
      <div class="skills-catalog">
        <article v-for="item in catalogItems" :key="item.skill.id" class="skills-tile">
          <header class="skills-bar">
            <h3>{{ item.skill.name }}</h3>
            <div class="skills-actions">
              <STag v-if="item.status" size="sm" variant="soft" :color="item.installed.length ? 'success' : 'warning'">
                {{ item.status }}
              </STag>
              <STag v-if="job(targetName(item))" size="sm" role="status">{{ job(targetName(item)) }}</STag>
              <template v-else>
                <SButton v-if="item.action" size="sm" variant="outline" :disabled="busy" @click="install(item)">
                  {{ item.action }}
                </SButton>
              </template>
            </div>
          </header>
          <p>{{ item.skill.description }}</p>
          <footer>
            <small>{{ displaySource(item.skill.source) }} · {{ item.skill.trustBadge }}</small>
            <div v-for="row in managedCopies(item)" :key="row.id" class="skills-bar">
              <small :title="row.path">{{ row.client }}{{ row.link ? ' · 链接' : '' }}</small>
              <div v-if="row.manageable" class="skills-actions">
                <SSwitch size="sm" :control-props="{ 'aria-label': row.client + ' ' + displayName(row.name) }" :model-value="row.enabled !== false"
                  :disabled="busy || !!job(row.name)" @update:model-value="toggleSkill(row)" />
                <SButton size="sm" variant="ghost" color="destructive" :disabled="busy || !!job(row.name)" @click="remove(row)">卸载</SButton>
              </div>
              <small v-else>目录只读</small>
              <small v-if="row.dependents?.length">请先停用 {{ row.dependents.join('、') }} 的链接</small>
            </div>
            <small v-if="item.occupied.length">{{ item.occupied.join('、') }} 已有同名目录或安装记录，已跳过。</small>
            <small v-if="job(targetName(item))">正在后台处理，可以切换页面。</small>
            <small v-else-if="item.action">安装到 {{ installTarget(item, scope) }}</small>
          </footer>
        </article>
      </div>
    </template>
    <template v-else>
      <div v-if="!error || entries.length" class="skills-meta">
        <h2>已安装 · {{ matches.length }}</h2>
        <span v-if="matches.length">单项按需峰值约 {{ peak }} tokens · 停用可恢复，卸载会备份。已打开的客户端可能需要重启。</span>
      </div>
      <p v-if="loading && !entries.length" role="status">正在读取技能目录…</p>
      <ul v-else-if="matches.length" class="skills-list">
        <li v-for="row in matches" :key="row.id" class="skills-row">
          <div class="skills-info">
            <div class="skills-line"><h3>{{ displayName(row.name) }}</h3><span>{{ row.client }} · {{ skillOrigin(row) }}</span></div>
            <code :title="row.path">{{ row.path }}</code>
            <small>{{ displaySource(row.source) || '来源未登记' }} · {{ skillAccess(row) }}{{ row.enabled === false ? ' · 已停用' : '' }}</small>
            <small v-if="row.dependents?.length">请先停用 {{ row.dependents.join('、') }} 的链接</small>
          </div>
          <div class="skills-estimate">
            <small>常驻约 {{ row.alwaysOnTokens }}</small>
            <small>按需约 {{ row.triggerTokens }} tokens</small>
          </div>
          <div class="skills-end">
            <template v-if="row.manageable">
              <SSwitch size="sm" :model-value="row.enabled !== false" :control-props="{ 'aria-label': row.client + ' ' + displayName(row.name) }"
                :disabled="busy || !!job(row.name)" @update:model-value="toggleSkill(row)" />
              <SButton size="sm" variant="ghost" color="destructive" :disabled="busy || !!job(row.name)"
                :aria-label="'卸载 ' + row.client + ' 的 ' + displayName(row.name)" @click="remove(row)">
                {{ job(row.name) || '卸载' }}
              </SButton>
            </template>
            <small v-else>只读</small>
          </div>
        </li>
      </ul>
      <div v-else-if="!error" class="skills-empty">
        <SEmpty size="sm" :description="scoped.length ? '没有符合筛选条件的技能。' : '此范围暂未发现已安装技能。'" />
        <SButton v-if="scoped.length" variant="outline" size="sm" @click="resetFilters">清除筛选</SButton>
      </div>
    </template>
  </section>
</template>

<style scoped>
.skills-library.page-content {
  container: skills / inline-size;
  grid-template-columns: minmax(0, 1fr);
  gap: 14px;
  color: var(--loom-fg);
  font-size: 14px;
}
.skills-library :is(h1,h2,h3,p,ul) { margin: 0; }
.skills-library :is(h1,h2,h3) { font-weight: 600; line-height: 1.4; overflow-wrap: anywhere; }
.skills-library h1 { font-size: 24px; letter-spacing: -.025em; }
.skills-library h2 { font-size: 15px; }
.skills-library h3 { font-size: 14px; }
.skills-bar, .skills-actions, .skills-meta, .skills-line {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
  min-width: 0;
}
.skills-bar, .skills-meta { justify-content: space-between; }
.skills-library :is(small,code), .skills-meta span, .skills-line span, .skills-note {
  font-size: 12px;
  color: var(--loom-muted);
  overflow-wrap: anywhere;
}
.skills-note, .skills-line span { font-size: 13px; }
.skill-filters { display: grid; grid-template-columns: minmax(120px, 2fr) minmax(170px, 3fr); align-items: center; gap: 8px; width: min(100%, 400px); }
.skill-filters > * { min-width: 0; width: 100%; }
@container skills (max-width: 650px) { .skill-filters { width: 100%; } }
.skills-library :is(.skills-tile,.skills-list) {
  background: var(--loom-surface);
  border: 1px solid var(--loom-border);
  border-radius: 10px;
  min-width: 0;
}
.skills-list { padding: 0; list-style: none; }
.skills-row {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto auto;
  align-items: center;
  gap: 16px;
  padding: 13px 16px;
}
.skills-row + .skills-row { border-top: 1px solid var(--loom-border); }
.skills-row:hover { background: var(--loom-raised); }
.skills-info, .skills-estimate, .skills-tile footer { display: grid; min-width: 0; gap: 4px; }
.skills-info code { font-family: var(--loom-mono); user-select: text; white-space: pre-wrap; }
.skills-estimate { font-variant-numeric: tabular-nums; }
.skills-end { display: flex; align-items: center; gap: 8px; }
.skills-catalog { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 340px), 1fr)); gap: 12px; }
.skills-tile { padding: 15px; display: grid; gap: 9px; grid-template-rows: auto 1fr auto; }
.skills-tile p { font-size: 13px; line-height: 1.6; color: var(--loom-detail); }
.skills-empty { display: grid; justify-items: center; gap: 8px; padding: 24px; border: 1px dashed var(--loom-border); border-radius: 10px; text-align: center; }
@container skills (max-width: 580px) {
  .skills-row { grid-template-columns: minmax(0,1fr) auto; gap: 8px; }
  .skills-estimate { grid-row: 2; display: flex; flex-wrap: wrap; }
  .skills-end { grid-column: 2; grid-row: 1; }
}
</style>
