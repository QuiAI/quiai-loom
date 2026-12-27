import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import lockfile from 'proper-lockfile';
import { z } from 'zod';
import { isPluginId, type GlobalSourcesResult, type LibrarySource } from '@quiai/loom-protocol';
import { atomicJson } from '../../runtime/operation-history.mjs';
import { isGlobalServiceRoot, resolveCanonicalPath, type ShadowWorkspace } from '../workspace/shadow-workspace.js';
import { documentUrl } from './document-reader.js';

export const globalSourcesFile = () => path.join(os.homedir(), '.config', 'quiteer-loom', 'global-sources.json');
export const sourceGroupsFile = () => path.join(os.homedir(), '.config', 'quiteer-loom', 'workspaces.json');

const root = z.string().refine(value => path.isAbsolute(value) && !value.includes('\0'));
const groupId = z.string().min(1);
const revision = z.number().int().positive().safe();
const sourceSchema = z.object({
  alias: z.string().trim().min(1),
  label: z.string().trim().min(1),
  url: z.string().trim().min(1),
  kind: z.enum(['feishu-table', 'lanhu', 'api-doc', 'scenario', 'mastergo', 'custom']),
  pluginId: z.string().refine(isPluginId),
  releaseVersion: z.string().trim().min(1),
  purpose: z.string().trim().optional(),
}).strict();
const draft = z.object({
  id: z.string().uuid().optional(), revision: revision.optional(), source: sourceSchema,
  global: z.boolean(), projects: z.array(root), groups: z.array(groupId),
  agentProjects: z.array(root), agentGroups: z.array(z.object({ id: groupId, projects: z.array(root).nonempty() }).strict()),
}).strict();
const stored = draft.extend({ id: z.string().uuid(), revision });
const inspection = z.object({
  action: z.literal('inspect'), id: z.string().uuid(), revision,
  schedule: z.object({ enabled: z.boolean(), minutes: z.number() }).strict().optional(),
  op: z.enum(['schedule', 'status', 'start', 'finish', 'forget', 'read', 'get', 'sync', 'select', 'enqueue', 'enqueue-refresh', 'retry-failed', 'confirm-blank', 'cancel', 'page']),
  selectedUrls: z.array(z.string().min(1)).optional(), pageUrl: z.string().min(1).optional(),
  confirmed: z.boolean().optional(),
}).strict();
const request = z.discriminatedUnion('action', [
  z.object({ action: z.literal('list'), projectRoot: z.union([root, z.literal('')]).optional(), all: z.boolean().optional() }).strict(),
  z.object({ action: z.literal('save'), entry: draft }).strict(),
  z.object({ action: z.literal('remove'), id: z.string().uuid(), revision, confirmed: z.literal(true) }).strict(),
]);
const groupSchema = z.array(z.object({ id: groupId, path: root, folders: z.array(root).optional() }));

function readFile(file: string): unknown {
  const stat = fs.lstatSync(file, { throwIfNoEntry: false });
  if (!stat) return [];
  if (!stat.isFile() || stat.nlink !== 1) throw new Error('资料库和工作区配置必须是独立的普通文件。');
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); }
  catch (cause) { throw new Error('读取资料库或工作区失败，已停止操作。', { cause }); }
}

function records(): LibrarySource[] {
  const parsed = z.array(stored).safeParse(readFile(globalSourcesFile()));
  if (!parsed.success || new Set(parsed.data.map(row => row.id)).size !== parsed.data.length ||
      new Set(parsed.data.map(row => row.source.alias.toLowerCase())).size !== parsed.data.length) {
    throw new Error('资料库格式异常，请检查原始文件。');
  }
  return parsed.data;
}

function projectKey(project: string) {
  return process.platform === 'win32' ? project.toLowerCase() : project;
}

function hasProject(projects: readonly string[], project: string) {
  return projects.some(entry => projectKey(entry) === projectKey(project));
}

export function registeredGroups() {
  const groups = new Map<string, string[]>();
  const registry = groupSchema.safeParse(readFile(sourceGroupsFile()));
  if (!registry.success) throw new Error('工作区配置无效，无法确认授权范围。');
  for (const group of registry.data) {
    if (groups.has(group.id)) throw new Error('工作区编号重复，无法确认授权范围。');
    groups.set(group.id, [group.path, ...(group.folders ?? [])].map(resolveCanonicalPath));
  }
  return groups;
}

function available(entries: LibrarySource[], projectRoot: string, agent: boolean) {
  if (!projectRoot || isGlobalServiceRoot(projectRoot)) return agent ? [] : entries.filter(row => row.global);
  const project = resolveCanonicalPath(projectRoot);
  const groups = entries.some(row => row.groups.length || (agent && row.agentGroups.length))
    ? registeredGroups() : new Map<string, string[]>();
  const direct: LibrarySource[] = [];
  const grouped: LibrarySource[] = [];
  const other: LibrarySource[] = [];
  for (const row of entries) {
    const own = hasProject(row.projects, project);
    const member = row.groups.filter(id => hasProject(groups.get(id) ?? [], project));
    if (agent) {
      const explicit = (own || row.global) && hasProject(row.agentProjects, project);
      const viaGroup = row.agentGroups.some(grant =>
        (row.global || member.includes(grant.id)) && hasProject(groups.get(grant.id) ?? [], project) &&
        hasProject(grant.projects, project));
      if (!explicit && !viaGroup) continue;
    }
    if (own) direct.push(row);
    else if (member.length) grouped.push(row);
    else if (row.global) other.push(row);
  }
  return [...direct, ...grouped, ...other];
}

/** Evaluate grants on every read, including offline MCP discovery and a warm daemon. */
export function agentLibrarySources(workspace: ShadowWorkspace) {
  return available(records(), workspace.paths.projectRoot, true).map(row => ({
    ...row.source, taskId: 'LIB-' + row.id.toUpperCase(), libraryId: row.id,
  }));
}

export function resolveLibraryInspection(workspace: ShadowWorkspace, raw: unknown) {
  if (!isGlobalServiceRoot(workspace.paths.projectRoot)) throw new Error('仅全局服务可预览资料库链接。');
  const parsed = inspection.safeParse(raw);
  if (!parsed.success) throw new Error('请核对资料库预览操作、链接和版本号。');
  const params = parsed.data;
  if (params.op === 'forget' && !params.confirmed) throw new Error('请先确认清除本站登录。');
  const entry = records().find(row => row.id === params.id && row.revision === params.revision && row.global);
  if (!entry) throw new Error('此链接已变更或不在全局范围内，请刷新资料库。');
  documentUrl(entry.source.url);
  return { params, source: entry.source };
}

function validateProject(project: string) {
  const real = fs.realpathSync(project);
  if (!fs.statSync(real).isDirectory() || isGlobalServiceRoot(real)) throw new Error('请选择实际的项目目录。');
  return real;
}

function validateEntry(input: z.infer<typeof draft>, previous?: LibrarySource): LibrarySource {
  documentUrl(input.source.url);
  const projects = [...new Set(input.projects.map(validateProject))];
  const groups = [...new Set(input.groups)];
  if (!input.global && !projects.length && !groups.length) throw new Error('请选择资料库的可见范围。');
  const registered = groups.length || input.agentGroups.length ? registeredGroups() : new Map<string, string[]>();
  if (groups.some(id => !registered.has(id))) throw new Error('工作区已变化，请刷新后重新选择。');
  const agentProjects = [...new Set(input.agentProjects.map(validateProject))];
  if (!input.global && agentProjects.some(project => !hasProject(projects, project))) throw new Error('只能授权已关联的项目。');
  if (new Set(input.agentGroups.map(grant => grant.id)).size !== input.agentGroups.length) {
    throw new Error('授权工作区不能重复。');
  }
  const agentGroups = input.agentGroups.map(grant => {
    const members = registered.get(grant.id);
    const approved = [...new Set(grant.projects.map(validateProject))];
    if ((!input.global && !groups.includes(grant.id)) || !members || approved.some(member => !hasProject(members, member))) {
      throw new Error('授权成员与工作区不一致，请重新核对。');
    }
    // Never expand approvals from the current registry. A new member needs an explicit grant.
    return { id: grant.id, projects: approved };
  });
  return {
    id: previous?.id ?? randomUUID(), revision: (previous?.revision ?? 0) + 1,
    source: input.source, global: input.global, projects, groups, agentProjects, agentGroups,
  };
}

/** Only the dedicated global service and the explicit management CLI expose this method. */
export function manageGlobalSources(workspace: ShadowWorkspace, raw: unknown): GlobalSourcesResult {
  if (!isGlobalServiceRoot(workspace.paths.projectRoot)) throw new Error('仅全局服务可管理资料库。');
  const parsed = request.safeParse(raw);
  if (!parsed.success) throw new Error('请核对资料库操作、链接、授权范围和版本号。');
  const input = parsed.data;
  if (input.action === 'list') {
    const entries = records();
    return { entries: input.all ? entries : available(entries, input.projectRoot ?? '', false) };
  }

  const file = globalSourcesFile();
  const dir = path.dirname(file);
  if (fs.lstatSync(dir, { throwIfNoEntry: false })?.isSymbolicLink()) throw new Error('资料库目录不能是符号链接。');
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const release = lockfile.lockSync(file, { realpath: false, stale: 30_000 });
  try {
    const entries = records();
    const identity = input.action === 'remove' ? input : input.entry;
    const previous = entries.find(row => row.id === identity.id);
    if ((identity.id && !previous) || previous?.revision !== identity.revision) {
      throw new Error('链接已被修改或移除，请刷新后再试。');
    }
    if (input.action === 'remove') {
      atomicJson(file, entries.filter(row => row.id !== input.id));
      return { entries: [] };
    }
    const entry = validateEntry(input.entry, previous);
    if (entries.some(row => row.id !== entry.id && row.source.alias.toLowerCase() === entry.source.alias.toLowerCase())) {
      throw new Error('资料库已使用此别名，请更换后再保存。');
    }
    if (previous) entries[entries.indexOf(previous)] = entry;
    else entries.push(entry);
    atomicJson(file, entries);
    return { entries: [entry] };
  } finally {
    release();
  }
}
