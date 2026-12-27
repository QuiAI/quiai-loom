import fs from 'node:fs';
import os from 'node:os';
import { createHash, randomBytes } from 'node:crypto';
import { ShadowWorkspace } from '../workspace/shadow-workspace.js';
import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import type { DirectoryWorkspace, DirectoryWorkspaceEdit } from '@quiai/loom-protocol';
import { projectContext, readDocument, saveDocument } from '../../runtime/operation-history.mjs';

const key = 'directoryWorkspaces';
type Legacy = { name: string; path: string; folders?: string[] };

function label(value: string) {
  if (typeof value !== 'string' || !value.trim() || value.trim().startsWith('--') || /[\r\n\0]/.test(value)) {
    throw new Error('请填写有效的工作区名称。');
  }
  return value.trim();
}

function directories(paths: string[], check: boolean) {
  if (!Array.isArray(paths) || !paths.length) throw new Error('工作区至少需要一个目录。');
  const result: string[] = [];
  for (const dir of paths) {
    if (typeof dir !== 'string' || !path.isAbsolute(dir) || dir.includes('\0')) throw new Error('请使用完整的目录路径。');
    const normalized = path.resolve(dir);
    if (check && !fs.statSync(normalized, { throwIfNoEntry: false })?.isDirectory()) {
      throw new Error('目录不存在或不可用：' + dir);
    }
    if (!result.some(item => path.relative(item, normalized) === '')) result.push(normalized);
  }
  return result;
}

// Copy only names and paths on first edit. The legacy registry still controls source permissions.
function seed(legacy: Legacy[]): DirectoryWorkspace[] {
  const names = new Set<string>();
  return legacy.map(item => {
    const base = item.name?.trim() || path.basename(item.path) || item.path;
    let name = base;
    for (let i = 2; names.has(name); i++) name = base + ' (' + i + ')';
    names.add(name);
    return { name, folders: directories([item.path, ...(item.folders ?? [])], false) };
  });
}

type LegacyReader = () => Promise<{ data: Legacy[] }>;

async function readGroups(readLegacy: LegacyReader) {
  const ctx = projectContext();
  const settings = readDocument(ctx, 'preferences') as Record<string, string>;
  const raw = Object.hasOwn(settings, key) ? JSON.parse(settings[key]) : seed((await readLegacy()).data);
  if (!Array.isArray(raw)) throw new Error('工作区配置格式错误。');
  const groups: DirectoryWorkspace[] = raw.map(row => ({ name: label(row.name), folders: directories(row.folders, false) }));
  if (new Set(groups.map(row => row.name)).size !== groups.length) throw new Error('工作区名称重复。');
  // Old collections have no identity. Derive it without writing on read, then
  // retain it across renames and membership changes. New collections get fresh IDs.
  const ids = new Map(groups.map((group, index) => {
    const id = raw[index].sourceId ?? createHash('sha256').update(group.name).digest('hex');
    if (typeof id !== 'string' || !/^[a-f0-9]{64}$/.test(id)) throw new Error('资料空间标识无效。');
    return [group, id as string] as const;
  }));
  if (new Set(ids.values()).size !== groups.length) throw new Error('资料空间标识重复。');
  return { ctx, settings, groups, ids };
}

function serviceRoot(id: string, create: boolean) {
  // A private service root gives the workspace its own source registry,
  // browser sessions and scheduler without choosing a member or copying grants.
  let root = os.homedir();
  for (const part of ['.config', 'quiteer-loom', 'source-workspaces', id]) {
    root = path.join(root, part);
    const stat = fs.lstatSync(root, { throwIfNoEntry: false });
    if (!stat && !create) return undefined;
    if (!stat) fs.mkdirSync(root, { mode: 0o700, recursive: true });
    if (!fs.lstatSync(root).isDirectory()) throw new Error('资料空间目录不可用。');
  }
  return fs.realpathSync(root);
}

// Monitoring includes existing source services without provisioning new ones.
// Keep them separate from the repositories eligible for Git operations.
export async function monitoredWorkspaces(readLegacy: LegacyReader) {
  const { groups, ids } = await readGroups(readLegacy);
  return groups.map(group => ({ ...group, service: serviceRoot(ids.get(group)!, false) }));
}

export async function sourceWorkspace(readLegacy: LegacyReader, name: string, expected?: string[]) {
  const { groups, ids } = await readGroups(readLegacy);
  const group = groups.find(row => row.name === name);
  if (!group || (expected && !isDeepStrictEqual(expected, group.folders))) throw new Error('工作区已变化，请重新选择。');
  const root = serviceRoot(ids.get(group)!, true)!;
  // Only open legacy project services that actually have local links.
  const legacyRoots = group.folders.filter(dir => {
    if (!fs.statSync(dir, { throwIfNoEntry: false })?.isDirectory()) return false;
    const file = path.join(new ShadowWorkspace(dir).paths.rootDir, 'sources.json');
    return fs.existsSync(file);
  });
  return { root, legacyRoots };
}

export async function directoryWorkspaces(readLegacy: LegacyReader,
  edit?: DirectoryWorkspaceEdit, expected?: DirectoryWorkspace[]) {
  const { ctx, settings, groups, ids } = await readGroups(readLegacy);
  if (edit === undefined) return groups;
  if (expected !== undefined && !isDeepStrictEqual(expected, groups)) throw new Error('工作区已变化，请重新打开后再操作。');
  const name = label(edit.name);
  const existing = groups.find(row => row.name === name);
  if (edit.op === 'create') {
    if (existing) throw new Error('工作区名称已存在。');
    groups.push({ name, folders: directories(edit.folders, true) });
  } else {
    if (!existing) throw new Error('工作区不存在。');
    switch (edit.op) {
      case 'rename': {
        const next = label(edit.next);
        if (groups.some(row => row !== existing && row.name === next)) throw new Error('工作区名称已存在。');
        existing.name = next;
        break;
      }
      case 'add':
        existing.folders = directories([...existing.folders, ...directories(edit.folders, true)], false);
        break;
      case 'remove': {
        if (edit.confirmed !== true) throw new Error('移除目录需要确认。');
        const [folder] = directories([edit.folder], false);
        const index = existing.folders.findIndex(dir => path.relative(dir, folder) === '');
        if (index < 0) throw new Error('工作区中没有此目录。');
        if (existing.folders.length === 1) throw new Error('请保留至少一个目录，或移除整个工作区。');
        existing.folders.splice(index, 1);
        break;
      }
      case 'delete':
        if (edit.confirmed !== true) throw new Error('移除工作区需要确认。');
        groups.splice(groups.indexOf(existing), 1);
        break;
      default: throw new Error('未知的工作区操作。');
    }
  }
  const stored = groups.map(group => ({ ...group, sourceId: ids.get(group) ??
    randomBytes(32).toString('hex') }));
  saveDocument(ctx, 'preferences', settings, { ...settings, [key]: JSON.stringify(stored) }, '修改工作区目录', name);
  return groups;
}

export function parseDirectoryEdit(args: string[]): DirectoryWorkspaceEdit | undefined {
  const [op = 'list', name, ...values] = args;
  if (op === 'list' && args.length <= 1) return;
  if (name && !name.startsWith('--')) {
    if ((op === 'create' || op === 'add') && values.length && values.every(v => v && !v.startsWith('--'))) {
      return { op, name, folders: values.map(dir => path.resolve(dir)) };
    }
    if (op === 'rename' && values.length === 1) return { op, name, next: values[0] };
    if (op === 'remove' && values.length === 2 && values[0] && !values[0].startsWith('--') && values[1] === '--yes') {
      return { op, name, folder: path.resolve(values[0]), confirmed: true };
    }
    if (op === 'delete' && values.length === 1 && values[0] === '--yes') return { op, name, confirmed: true };
  }
  throw new Error('请使用 workspaces folders list、create/add <名称> <目录...>、rename <名称> <新名称>、remove <名称> <目录> --yes 或 delete <名称> --yes。');
}
