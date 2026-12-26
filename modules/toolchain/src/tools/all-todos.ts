import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { isGlobalServiceRoot, globalServiceRoot, resolveCacheBaseDir, ShadowWorkspace } from '../workspace/shadow-workspace.js';
import { listWorkspaceTodos, type WorkspaceTodo } from './todos.js';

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

export function listAllTodos(globalWorkspace?: ShadowWorkspace): AllTodosResult {
  if (globalWorkspace && !isGlobalServiceRoot(globalWorkspace.paths.projectRoot)) {
    throw new Error('只有全局服务可读取全部待办。');
  }
  // Keep the historic grouped response shape for CLI clients, with one personal queue.
  const group: TodoGroup = { projectRoot: '', workspace: '全局', todos: [] };
  try {
    const service = path.join(os.homedir(), '.config', 'quiteer-loom', 'global-service');
    if (!globalWorkspace && !fs.existsSync(service) && !fs.existsSync(resolveCacheBaseDir())) {
      return { groups: [group], incomplete: false };
    }
    const workspace = globalWorkspace ?? new ShadowWorkspace(globalServiceRoot());
    group.todos = listWorkspaceTodos(workspace, 'all');
    group.todoProjectHash = workspace.paths.projectHash;
    return { groups: [group], incomplete: false };
  } catch (error) {
    group.error = error instanceof Error ? error.message : String(error);
    return { groups: [group], incomplete: true, error: group.error };
  }
}
