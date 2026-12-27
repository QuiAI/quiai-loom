import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const harnessDir = () => path.join(os.homedir(), '.config', 'quiteer-loom', 'harness');
export const harnessStateFile = () => path.join(harnessDir(), 'state.json');
export const workspaceRegistryFile = () => path.join(os.homedir(), '.config', 'quiteer-loom', 'workspaces.json');

// Only the exact registered Git root may override the desktop selection.
export function harnessProjectForRepository(repository: string, selected: string): string {
  if (!selected || !repository) return selected;
  const relative = path.relative(repository, selected);
  if (!path.isAbsolute(relative) && relative !== '..' && !relative.startsWith('..' + path.sep)) return selected;
  try {
    if (!fs.existsSync(path.join(repository, '.git'))) return '';
    const registry = JSON.parse(fs.readFileSync(workspaceRegistryFile(), 'utf8'));
    if (!Array.isArray(registry)) return '';
    for (const entry of registry) {
      const roots = [entry?.path, ...(Array.isArray(entry?.folders) ? entry.folders : [])];
      if (roots.some(root => typeof root === 'string' && path.isAbsolute(root) && !path.relative(repository, root))) {
        return repository;
      }
    }
  } catch { /* Unknown repositories stay disconnected. */ }
  return '';
}
export interface Contribution {
  tools: string[];
  skills: readonly { name: string; description: string; instructions: string }[];
  server?: { command: string; args: string[] };
}
export interface HarnessState { enabled: boolean; project: string; followCwd?: boolean; disabled?: string[]; binary?: string; contributions?: Record<string, Contribution> }

export function readHarnessState(): HarnessState {
  const state = JSON.parse(fs.readFileSync(harnessStateFile(), 'utf8'));
  if (typeof state.enabled !== 'boolean' || typeof state.project !== 'string'
    || (state.followCwd !== undefined && typeof state.followCwd !== 'boolean')
    || (state.disabled !== undefined && (!Array.isArray(state.disabled) || !state.disabled.every((item: unknown) => typeof item === 'string')))) throw new Error('自动接入设置损坏。');
  return state;
}

export function activeHarnessProject(): string {
  try {
    const state = readHarnessState();
    return state.enabled ? state.project : '';
  } catch { return ''; }
}
