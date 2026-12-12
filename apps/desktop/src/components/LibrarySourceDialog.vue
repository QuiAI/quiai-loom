<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { SAlert, SButton, SDialog, SInput, SLabel, SSelect } from '@vean/ui';
import type { LibraryLink, LibrarySource, LibrarySourceOptions } from '@shadow/protocol';
import { pickWorkspaceDirectory, type RegisteredWorkspace } from '../composables/useShadowBridge';
import { globalSources } from '../services/globalSources';
import { sourceKinds, workspaceMembers, workspaceOptions } from '../modules/source-browser';

const props = defineProps<{
  workspaces: RegisteredWorkspace[];
  projectRoot: string;
  local?: { owner: RegisteredWorkspace; source: LibraryLink; save: (source: LibraryLink) => Promise<void> };
  entry?: LibrarySource;
  importSource?: LibraryLink;
  kinds?: readonly LibraryLink['kind'][];
}>();
const emit = defineEmits<{ close: []; saved: [entry?: LibrarySource] }>();
const initial = props.entry?.source ?? props.importSource ?? props.local?.source;
const prefix = props.local ? 'source' : 'library';
const kind = initial?.kind ?? props.kinds?.[0] ?? 'api-doc';
const source = ref<LibraryLink>({
  kind,
  pluginId: initial?.pluginId ?? sourceKinds[kind].pluginId,
  label: initial?.label ?? '',
  url: initial?.url ?? '',
  alias: initial?.alias ?? '',
  purpose: initial?.purpose ?? '',
  releaseVersion: initial?.releaseVersion ?? '',
});
const kindOptions = Object.entries(sourceKinds).filter(([value]) => !props.kinds || props.kinds.includes(value as LibraryLink['kind']))
  .map(([value, item]) => ({ value, label: item.label }));
const title = props.local ? '编辑工作区链接' : props.entry ? '编辑资料库链接' : props.importSource ? '共享到资料库' : '添加资料库链接';
const description = props.local ? props.local.owner.name + ' · ' + props.local.owner.path
  : props.importSource ? '复制一份链接，原工作区的登记和权限保持不变。同名别名优先使用原链接。' : undefined;
// A new grant snapshots only the selected directory, never sibling projects
// or future additions to the workspace. Editing and importing retain their policy.
const root = initial ? '' : props.projectRoot;
const owner = root && props.workspaces.find(ws => workspaceMembers(ws).includes(root));
const defaults = root && !owner ? [root] : [];
const groups = ref(props.entry?.groups.slice() ?? (owner ? [owner.id] : []));
const projects = ref(props.entry?.projects.slice() ?? [...defaults]);
const agentProjects = ref(props.entry?.agentProjects.slice() ?? [...defaults]);
const agentGroups = ref<LibrarySourceOptions['agentGroups']>(
  props.entry?.agentGroups.map(grant => ({ id: grant.id, projects: grant.projects.slice() })) ?? (owner ? [{ id: owner.id, projects: [root] }] : []),
);
const saving = ref(false);
const error = ref('');
// The management CLI can associate a globally visible link with specific projects for ordering.
const unchangedGlobal = computed(() => props.entry?.global &&
  JSON.stringify([groups.value, projects.value]) === JSON.stringify([props.entry.groups, props.entry.projects]));
const global = computed(() => (!groups.value.length && !projects.value.length) || !!unchangedGlobal.value);
const groupOptions = computed(() => {
  const options = workspaceOptions(props.workspaces);
  for (const id of [...groups.value, ...agentGroups.value.map(grant => grant.id)]) {
    if (!options.some(item => item.value === id)) options.push({ value: id, label: '已移除的工作区 ' + id });
  }
  return options;
});
const projectOptions = computed(() => [...new Set([
  ...props.workspaces.flatMap(workspaceMembers), ...projects.value, ...agentProjects.value,
])].filter(Boolean).map(value => ({ value, label: value })));
const agentOptions = computed(() => [
  ...groupOptions.value.filter(item => global.value || groups.value.includes(item.value)).map(({ value, label }) => {
    const workspace = props.workspaces.find(ws => ws.id === value);
    const members = workspace ? workspaceMembers(workspace) : [];
    const grant = agentGroups.value.find(item => item.id === value);
    const count = grant ? grant.projects.filter(project => members.includes(project)).length + '/' : '';
    return { value: 'w:' + value, label: label + ' · ' + count + members.length + ' 个项目' };
  }),
  ...projectOptions.value.filter(item => global.value || projects.value.includes(item.value))
    .map(({ value, label }) => ({ value: 'p:' + value, label: '仅 ' + label })),
]);
const grants = computed({
  get: () => [...agentGroups.value.map(item => 'w:' + item.id), ...agentProjects.value.map(path => 'p:' + path)],
  set: (values: string[]) => {
    agentProjects.value = values.filter(value => value.startsWith('p:')).map(value => value.slice(2));
    // Keep the original member list until the user explicitly removes and reselects that workspace.
    agentGroups.value = props.workspaces.filter(ws => values.includes('w:' + ws.id))
      .map(ws => agentGroups.value.find(item => item.id === ws.id) ?? { id: ws.id, projects: workspaceMembers(ws) });
  },
});
watch([groups, projects], () => {
  agentProjects.value = agentProjects.value.filter(path => projects.value.includes(path));
  agentGroups.value = agentGroups.value.filter(item => groups.value.includes(item.id));
}, { deep: true });
watch(() => [source.value.url, source.value.kind, source.value.pluginId], () => {
  if (initial) grants.value = [];
});

async function chooseDirectory() {
  try {
    const { path } = await pickWorkspaceDirectory();
    if (path && !projects.value.includes(path)) projects.value.push(path);
  } catch (reason) {
    error.value = reason instanceof Error ? reason.message : String(reason);
  }
}

async function save() {
  if (saving.value) return;
  const link = source.value;
  const label = link.label.trim() || link.alias.trim();
  if (!label || !link.url.trim()) {
    error.value = '请填写名称和链接。';
    return;
  }
  saving.value = true;
  error.value = '';
  try {
    const item = {
      ...link, label, url: link.url.trim(), alias: link.alias.trim() || label,
      pluginId: link.pluginId.trim() || sourceKinds[link.kind].pluginId,
      releaseVersion: link.releaseVersion.trim() || '未标注版本',
    };
    if (props.local) {
      await props.local.save({ ...props.local.source, ...item });
      emit('saved');
      return;
    }
    const { entries } = await globalSources({
      action: 'save',
      entry: {
        ...(props.entry && { id: props.entry.id, revision: props.entry.revision }),
        source: item,
        global: global.value, groups: groups.value, projects: projects.value,
        agentGroups: agentGroups.value, agentProjects: agentProjects.value,
      },
    });
    if (!entries[0]) throw new Error('未能确认保存结果，请刷新资料库。');
    emit('saved', entries[0]);
  } catch (reason) {
    error.value = reason instanceof Error ? reason.message : String(reason);
  } finally {
    saving.value = false;
  }
}
</script>

<template>
  <SDialog :open="true" class="source-popup" :ui="{ content: 'field-focus-gutter' }" :title="title"
    :description="description"
    @update:open="open => { if (!open && !saving) emit('close') }">
    <form id="library-source-form" class="section-stack" :aria-busy="saving" @submit.prevent="save">
      <SAlert v-if="error" color="destructive" :description="error" role="alert" />
      <div class="source-form-meta">
        <div class="source-form-field">
          <SLabel :for="prefix + '-label'">名称</SLabel>
          <SInput v-model="source.label" :control-props="{ id: prefix + '-label' }" :disabled="saving" />
        </div>
        <div class="source-form-field">
          <SLabel for="library-kind">类型</SLabel>
          <SSelect v-model="source.kind" :items="kindOptions" :disabled="saving || !!local || kindOptions.length === 1" :trigger-props="{ id: 'library-kind' }"
            @update:model-value="value => source.pluginId = sourceKinds[value as LibraryLink['kind']].pluginId" />
        </div>
      </div>
      <div class="source-form-field">
        <SLabel :for="prefix + '-url'">链接</SLabel>
        <SInput v-model="source.url" :control-props="{ id: prefix + '-url' }" :disabled="saving" placeholder="https://" />
      </div>
      <div v-if="!local" class="source-form-field">
        <SLabel for="library-workspaces">工作区</SLabel>
        <SSelect v-model="groups" multiple :items="groupOptions" :disabled="saving || !groupOptions.length"
          :trigger-props="{ id: 'library-workspaces' }" placeholder="全局（不选工作区）" />
      </div>
      <details v-if="!local" :open="projects.length > 0">
        <summary>指定项目目录{{ projects.length ? ' · ' + projects.length : '' }}</summary>
        <div class="project-picker">
          <SSelect v-model="projects" multiple :items="projectOptions" :disabled="saving || !projectOptions.length"
            :trigger-props="{ 'aria-label': '单独指定项目目录' }" placeholder="选择目录" />
          <SButton type="button" size="sm" variant="outline" :disabled="saving" @click="chooseDirectory">浏览…</SButton>
        </div>
        <p class="muted">目录和工作区并列生效。仅指定目录时，请清空工作区选择。</p>
      </details>
      <div v-if="!local" class="source-form-field">
        <SLabel for="library-agents">允许已接入 AI 读取</SLabel>
        <SSelect v-model="grants" multiple :items="agentOptions" :disabled="saving || !agentOptions.length"
          :trigger-props="{ id: 'library-agents' }" placeholder="选择可读取的项目" />
        <span class="muted">{{ grants.length ? '仅允许读取已选项目，不含回填。新增项目需重新选择。' : '尚未选择项目，AI 无法读取。' }}</span>
      </div>
      <details :open="!!local">
        <summary>别名、用途与版本</summary>
        <div class="source-form-meta">
          <div class="source-form-field">
            <SLabel for="library-alias">别名</SLabel>
            <SInput v-model="source.alias" :control-props="{ id: 'library-alias' }" placeholder="默认使用名称" :disabled="saving" />
          </div>
          <div class="source-form-field">
            <SLabel for="library-version">业务版本</SLabel>
            <SInput v-model="source.releaseVersion" :control-props="{ id: 'library-version' }" :disabled="saving" />
          </div>
          <div class="source-form-field">
            <SLabel for="library-purpose">用途</SLabel>
            <SInput v-model="source.purpose" :control-props="{ id: 'library-purpose' }" :disabled="saving" />
          </div>
          <div v-if="!local && source.kind === 'custom'" class="source-form-field">
            <SLabel for="library-plugin">插件 ID</SLabel>
            <SInput v-model="source.pluginId" :control-props="{ id: 'library-plugin' }" :disabled="saving" />
          </div>
        </div>
      </details>
    </form>
    <template #footer>
      <span v-if="!local" class="muted">{{ global ? '全局可见' : '仅在所选范围可见' }}</span>
      <SButton variant="ghost" size="sm" :disabled="saving" @click="emit('close')">取消</SButton>
      <SButton color="primary" size="sm" type="submit" form="library-source-form" :disabled="saving">
        {{ saving ? '保存中…' : '保存链接' }}
      </SButton>
    </template>
  </SDialog>
</template>

<style scoped>
summary { cursor: pointer; font-size: 13px; }
details > div { margin-top: 8px; }
.project-picker { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 8px; }
.muted { font-size: 12px; line-height: 1.55; margin: 0 auto 0 0; }
</style>
