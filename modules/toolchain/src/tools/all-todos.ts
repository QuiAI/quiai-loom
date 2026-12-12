import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { isGlobalServiceRoot, resolveCanonicalPath, ShadowWorkspace } from '../workspace/shadow-workspace.js';
import { listWorkspaceTodos, resolveTodoWorkspace, type WorkspaceTodo } from './todos.js';

export interface TodoGroup {
  projectRoot: string;
  workspace: string;
  todoProjectHash?: string;
  todos: WorkspaceTodo[];
  error?: string;
}

export interface AllTodosResult {
  groups: TodoGroup[];
  incomplete: boolean;
  error?: string;
}

function readRegistry(file: string): unknown[] {
  const stat = fs.lstatSync(file, { throwIfNoEntry: false });
  if (!stat) return [];
  if (!stat.isFile() || stat.nlink !== 1) throw new Error('工作区登记文件不可用。');
  const rows: unknown = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (!Array.isArray(rows)) throw new Error('工作区登记内容无效。');
  return rows;
}

function readGroup(target: TodoGroup, workspace: ShadowWorkspace) {
  // A conflicting registration must never present another queue under this group's identity.
  if (resolveTodoWorkspace(workspace).paths.projectHash !== workspace.paths.projectHash) {
    target.error = '工作区目录归属冲突，请检查工作区登记。';
    return;
  }
  const todos = listWorkspaceTodos(workspace, 'all');
  // Isolate a malformed legacy queue before it can break the combined view or
  // make two rows address the same mutation target.
  if (new Set(todos.map(todo => todo.id)).size !== todos.length || todos.some(todo =>
    !['pending', 'in-progress', 'done'].includes(todo.status) || !['normal', 'high'].includes(todo.priority) ||
    (todo.attachments != null && (!Array.isArray(todo.attachments) ||
      todo.attachments.some(attachment => !attachment || typeof attachment.id !== 'string'))))) {
    target.error = '待办编号重复或数据格式无效，请检查待办文件。';
    return;
  }
  target.todoProjectHash = workspace.paths.projectHash;
  target.todos = todos;
}

/** Read only the registered primary roots and the shared queue. Never hydrate or start project daemons. */
export function listAllTodos(globalWorkspace?: ShadowWorkspace): AllTodosResult {
  if (globalWorkspace && !isGlobalServiceRoot(globalWorkspace.paths.projectRoot)) {
    throw new Error('只有全局服务可读取所有工作区的待办。');
  }
  const config = path.join(os.homedir(), '.config', 'quiteer-loom');
  const service = path.join(config, 'global-service');
  const cache = globalWorkspace && path.dirname(globalWorkspace.paths.rootDir);
  const shared: TodoGroup = { projectRoot: '', workspace: '全局', todos: [] };
  const groups = [shared];
  try {
    // The CLI is read-only, including on a fresh machine without a service directory.
    const stat = fs.lstatSync(service, { throwIfNoEntry: false });
    if (stat && !stat.isDirectory()) shared.error = '全局服务目录不可用。';
    else if (stat) readGroup(shared, globalWorkspace ?? new ShadowWorkspace(service));
  } catch {
    shared.error = '无法读取全局待办，请检查待办文件与读取权限。';
  }

  let rows: unknown[];
  try {
    rows = readRegistry(path.join(config, 'workspaces.json'));
  } catch {
    return { groups, incomplete: true, error: '无法读取工作区登记，请检查 workspaces.json 的内容与读取权限。' };
  }
  const seen = new Set<string>();
  let invalid = 0;
  for (const entry of rows) {
    const row = entry as { path?: unknown; name?: unknown } | null;
    if (typeof row?.path !== 'string' || !path.isAbsolute(row.path) || row.path.includes('\0')) {
      invalid++;
      continue;
    }
    const projectRoot = resolveCanonicalPath(row.path);
    const key = process.platform === 'win32' ? projectRoot.toLowerCase() : projectRoot;
    if (seen.has(key)) continue;
    seen.add(key);
    const workspace = typeof row.name === 'string' && row.name ? row.name : path.basename(projectRoot) || projectRoot;
    const group: TodoGroup = { projectRoot, workspace, todos: [] };
    try {
      if (isGlobalServiceRoot(projectRoot)) continue;
      if (!fs.statSync(projectRoot, { throwIfNoEntry: false })?.isDirectory()) {
        group.error = '工作区目录不存在或已失效，请检查登记路径。';
      } else {
        readGroup(group, new ShadowWorkspace(projectRoot, cache));
      }
    } catch {
      group.error = '无法读取工作区待办，请检查目录、待办文件与读取权限。';
    }
    groups.push(group);
  }
  return {
    groups,
    incomplete: invalid > 0 || groups.some(group => Boolean(group.error)),
    ...(invalid ? { error: '有 ' + invalid + ' 条工作区登记缺少有效的绝对路径，已跳过。' } : {}),
  };
}
