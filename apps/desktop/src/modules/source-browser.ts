import type { LibraryLink, LibrarySource } from '@shadow/protocol';
import type { RegisteredWorkspace } from '../composables/useShadowBridge';

export const sourceKinds = {
  'api-doc': { label: '接口文档', pluginId: 'builtin-document' },
  scenario: { label: '自定义场景', pluginId: 'builtin-document' },
  'feishu-table': { label: '飞书资料', pluginId: 'quiteer-plugin-feishu-tables' },
  lanhu: { label: '蓝湖原型', pluginId: 'quiteer-plugin-lanhu' },
  mastergo: { label: 'MasterGo', pluginId: 'quiteer-plugin-mastergo' },
  custom: { label: '自定义', pluginId: 'custom-plugin' },
} satisfies Record<LibraryLink['kind'], { label: string; pluginId: string }>;

export function workspaceMembers(workspace: RegisteredWorkspace): string[] {
  return [...new Set([workspace.path, ...(workspace.folders ?? [])])];
}

export type SourceRow = {
  key: string;
  source: LibraryLink;
  scopes: string[];
  attribution: string;
} & ({ owner: RegisteredWorkspace; entry?: never } | { entry: LibrarySource; owner?: never });

export function workspaceOptions(workspaces: RegisteredWorkspace[]) {
  const names = workspaces.map(ws => ws.name);
  return workspaces.map(ws => ({
    value: ws.id,
    label: names.indexOf(ws.name) === names.lastIndexOf(ws.name) && !['全部工作区', '全局'].includes(ws.name)
      ? ws.name : ws.name + ' · ' + ws.path,
  }));
}

/** Resolve ownership from the source registry, never from top-bar selection or Agent permissions. */
export function sourceBrowserData(workspaces: RegisteredWorkspace[], entries: LibrarySource[], windows = false) {
  const options = new Map([['all', '全部工作区'], ['global', '全局']]);
  const projectKey = (project: string) => windows ? project.replaceAll('\\', '/').toLowerCase() : project;
  const directories = new Map<string, Set<string>>();
  const rows: SourceRow[] = [];
  const labels = new Map(workspaceOptions(workspaces).map(item => [item.value, item.label]));
  for (const owner of workspaces) {
    const scope = 'workspace:' + owner.id;
    const attribution = labels.get(owner.id)!;
    options.set(scope, attribution);
    for (const path of workspaceMembers(owner)) {
      const key = projectKey(path);
      const groups = directories.get(key) ?? new Set<string>();
      groups.add(scope);
      directories.set(key, groups);
    }
    for (const source of owner.sources) {
      rows.push({ key: JSON.stringify(['local', owner.id, owner.path, source.alias]), owner, source, scopes: [scope], attribution });
    }
  }
  for (const entry of entries) {
    const scopes = new Set<string>();
    const names: string[] = [];
    if (entry.global) { scopes.add('global'); names.push('全局'); }
    for (const id of entry.groups) {
      const key = 'workspace:' + id;
      const label = labels.get(id) ?? '已移除的工作区 ' + id;
      scopes.add(key);
      options.set(key, label);
      names.push(label);
    }
    for (const directory of entry.projects) {
      const key = 'project:' + projectKey(directory);
      const groups = directories.get(projectKey(directory));
      for (const group of groups ?? []) scopes.add(group);
      scopes.add(key);
      options.set(key, '仅目录 · ' + directory);
      names.push(directory);
    }
    rows.push({ key: 'library:' + entry.id, entry, source: entry.source, scopes: [...scopes], attribution: names.join('、') });
  }
  return { rows, options: Array.from(options, ([value, label]) => ({ value, label })) };
}

export function filterSourceRows(rows: SourceRow[], scope: string, search: string, kinds?: readonly LibraryLink['kind'][]) {
  const query = search.trim().toLowerCase();
  return rows.filter(({ source, scopes, attribution }) => {
    if (kinds && !kinds.includes(source.kind)) return false;
    if (scope !== 'all' && !scopes.includes(scope)) return false;
    return !query || [source.label, source.alias, source.url, source.releaseVersion, source.purpose,
      source.kind, sourceKinds[source.kind]?.label, attribution].some(value => value?.toLowerCase().includes(query));
  });
}

/** A delayed confirmation must not touch another workspace or a replacement under the same alias. */
export function localSourceOwner(row: SourceRow, workspaces: RegisteredWorkspace[]) {
  if (!row.owner) throw new Error('资料库链接不能作为工作区链接操作。');
  const { id, path } = row.owner;
  const owner = workspaces.find(ws => ws.id === id && ws.path === path);
  const current = owner?.sources.find(source => source.alias === row.source.alias);
  if (!owner || !current || current.url !== row.source.url || current.kind !== row.source.kind || current.pluginId !== row.source.pluginId) {
    throw new Error('工作区或链接已变更，请刷新后再试。');
  }
  return owner;
}
