import { invoke } from '@tauri-apps/api/core';

export interface RegisteredWorkspace {
  id: string;
  name: string;
  path: string;
  folders: string[];
  sources?: unknown[];
}

let registryBaseline: string | null = null;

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
      const folders = baseFolders.includes(path) ? baseFolders : [path, ...baseFolders];
      return {
        id: typeof w.id === 'string' && w.id ? w.id : `ws-${idx + 1}`,
        name:
          typeof w.name === 'string' && w.name.trim()
            ? w.name.trim()
            : path.split(/[\/]/).filter(Boolean).pop() ?? path,
        path,
        folders,
        sources: Array.isArray(w.sources) ? w.sources : [],
      };
    });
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
  const existing = current.find((w) => w.path === picked.path);
  if (existing) {
    return { added: existing, list: current };
  }
  const name =
    picked.name?.trim() || picked.path.split(/[\/]/).filter(Boolean).pop() || picked.path;
  const nextItem: RegisteredWorkspace = {
    id: `ws-${Date.now().toString(36)}`,
    name,
    path: picked.path,
    folders: [picked.path],
    sources: [],
  };
  const nextList = [...current, nextItem];
  if (registryBaseline !== null) {
    const jsonStr = JSON.stringify(nextList, null, 2);
    const mergedRaw = await invoke<string>('write_workspaces_registry', {
      jsonStr,
      before: registryBaseline,
    });
    registryBaseline = mergedRaw;
    return { added: nextItem, list: normalizeWorkspaces(JSON.parse(mergedRaw)) };
  }
  return { added: nextItem, list: nextList };
}
