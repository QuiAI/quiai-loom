import { invoke } from '@tauri-apps/api/core';

export interface RegisteredWorkspace {
  id: string;
  name: string;
  path: string;
  folders: string[];
  sources?: unknown[];
}

let registryBaseline: string | null = null;

function normalizePathKey(p: string): string {
  return p.trim().replace(/[\\/]+$/, '').toLowerCase();
}

function normalizeWorkspaces(rawList: unknown): RegisteredWorkspace[] {
  if (!Array.isArray(rawList)) return [];
  return rawList
    .filter(
      (item): item is Record<string, unknown> =>
        Boolean(item && typeof item === 'object' && typeof (item as Record<string, unknown>).path === 'string'),
    )
    .map((w, idx) => {
      const path = String(w.path).trim();
      const baseFolders = Array.isArray(w.folders)
        ? w.folders.filter((f): f is string => typeof f === 'string' && Boolean(f.trim()))
        : [];
      const seen = new Set<string>();
      const folders: string[] = [];
      for (const candidate of [path, ...baseFolders]) {
        const key = normalizePathKey(candidate);
        if (!key || seen.has(key)) continue;
        seen.add(key);
        folders.push(candidate.trim());
      }
      return {
        id: typeof w.id === 'string' && w.id ? w.id : `ws-${idx + 1}`,
        name:
          typeof w.name === 'string' && w.name.trim()
            ? w.name.trim()
            : path.split(/[\\/]/).filter(Boolean).pop() ?? path,
        path: folders[0] ?? path,
        folders,
        sources: Array.isArray(w.sources) ? w.sources : [],
      };
    });
}

async function persistWorkspaces(nextList: RegisteredWorkspace[]): Promise<RegisteredWorkspace[]> {
  if (registryBaseline === null) {
    try {
      const currentRaw = await invoke<string>('read_workspaces_registry');
      registryBaseline = currentRaw || '[]';
    } catch {
      registryBaseline = '[]';
    }
  }
  const jsonStr = JSON.stringify(nextList, null, 2);
  const mergedRaw = await invoke<string>('write_workspaces_registry', {
    jsonStr,
    before: registryBaseline,
  });
  registryBaseline = mergedRaw;
  return normalizeWorkspaces(JSON.parse(mergedRaw || '[]'));
}

export async function loadWorkspacesRegistry(): Promise<RegisteredWorkspace[]> {
  registryBaseline = null;
  const raw = await invoke<string>('read_workspaces_registry');
  const saved = normalizeWorkspaces(JSON.parse(raw || '[]'));
  registryBaseline = raw || '[]';
  return saved;
}

export async function pickAndAddWorkspace(
  current: RegisteredWorkspace[],
  initialDir = '',
): Promise<{ added?: RegisteredWorkspace; list: RegisteredWorkspace[] }> {
  const raw = await invoke<string>('pick_workspace_directory', { initialDir });
  const picked = JSON.parse(raw) as { cancelled?: boolean; path?: string; name?: string };
  if (picked.cancelled || !picked.path) {
    return { list: current };
  }
  const pickedKey = normalizePathKey(picked.path);
  const existing = current.find((w) => normalizePathKey(w.path) === pickedKey);
  if (existing) {
    return { added: existing, list: current };
  }
  const name =
    picked.name?.trim() || picked.path.split(/[\\/]/).filter(Boolean).pop() || picked.path;
  const nextItem: RegisteredWorkspace = {
    id: `ws-${Date.now().toString(36)}`,
    name,
    path: picked.path,
    folders: [picked.path],
    sources: [],
  };
  const saved = await persistWorkspaces([...current, nextItem]);
  const added = saved.find((w) => w.id === nextItem.id || normalizePathKey(w.path) === pickedKey) ?? nextItem;
  return { added, list: saved };
}

export async function renameWorkspaceInRegistry(
  current: RegisteredWorkspace[],
  id: string,
  nextName: string,
): Promise<RegisteredWorkspace[]> {
  const trimmed = nextName.trim();
  if (!trimmed) throw new Error('工作区名称不能为空');
  const nextList = current.map((w) => (w.id === id ? { ...w, name: trimmed } : w));
  return persistWorkspaces(nextList);
}

export async function removeWorkspaceFromRegistry(
  current: RegisteredWorkspace[],
  id: string,
): Promise<RegisteredWorkspace[]> {
  const nextList = current.filter((w) => w.id !== id);
  return persistWorkspaces(nextList);
}

export async function pickAndAddWorkspaceFolder(
  current: RegisteredWorkspace[],
  id: string,
  initialDir = '',
): Promise<{ addedFolder?: string; list: RegisteredWorkspace[] }> {
  const raw = await invoke<string>('pick_workspace_directory', { initialDir });
  const picked = JSON.parse(raw) as { cancelled?: boolean; path?: string };
  if (picked.cancelled || !picked.path) {
    return { list: current };
  }
  const target = current.find((w) => w.id === id);
  if (!target) return { list: current };
  const pickedKey = normalizePathKey(picked.path);
  if (target.folders.some((f) => normalizePathKey(f) === pickedKey)) {
    return { list: current };
  }
  const nextList = current.map((w) =>
    w.id === id ? { ...w, folders: [...w.folders, picked.path!] } : w,
  );
  const saved = await persistWorkspaces(nextList);
  return { addedFolder: picked.path, list: saved };
}

export async function removeWorkspaceFolderFromRegistry(
  current: RegisteredWorkspace[],
  id: string,
  folderPath: string,
): Promise<RegisteredWorkspace[]> {
  const target = current.find((w) => w.id === id);
  if (!target) return current;
  const rmKey = normalizePathKey(folderPath);
  const remaining = target.folders.filter((f) => normalizePathKey(f) !== rmKey);
  if (remaining.length === 0) {
    throw new Error('工作区至少需要保留一个目录，如需删除整个工作区请点击移除工作区。');
  }
  const nextPrimary = normalizePathKey(target.path) === rmKey ? remaining[0] : target.path;
  const nextList = current.map((w) =>
    w.id === id ? { ...w, path: nextPrimary, folders: remaining } : w,
  );
  return persistWorkspaces(nextList);
}

export async function setPrimaryWorkspaceFolderInRegistry(
  current: RegisteredWorkspace[],
  id: string,
  folderPath: string,
): Promise<RegisteredWorkspace[]> {
  const target = current.find((w) => w.id === id);
  if (!target) return current;
  const key = normalizePathKey(folderPath);
  const others = target.folders.filter((f) => normalizePathKey(f) !== key);
  const nextList = current.map((w) =>
    w.id === id ? { ...w, path: folderPath, folders: [folderPath, ...others] } : w,
  );
  return persistWorkspaces(nextList);
}
