export function folderLabel(path: string, folders: string[]) {
  const parts = path.split(/[\\/]/);
  const separator = path.includes('\\') ? '\\' : '/';
  let label = parts.pop() || path;
  while (parts.length && folders.some(other => other !== path && other.endsWith(separator + label))) {
    label = parts.pop() + separator + label;
  }
  return label;
}

// Bound native calls when a workspace contains many repositories. Preserve the
// configured order even if one repository is slow, inaccessible or missing.
export async function readWorkspace<T>(folders: string[], read: (root: string) => Promise<T>, signal: AbortSignal) {
  const results: ({ root: string; data: T } | { root: string; error: unknown })[] = [];
  let next = 0;
  async function worker() {
    while (!signal.aborted && next < folders.length) {
      const index = next++;
      const root = folders[index];
      try {
        results[index] = { root, data: await read(root) };
      } catch (error) {
        results[index] = { root, error };
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(3, folders.length) }, worker));
  return results;
}
