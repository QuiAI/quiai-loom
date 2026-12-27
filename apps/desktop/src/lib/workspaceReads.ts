// Bound native calls when a workspace contains many repositories. Preserve the
// configured order even if one repository is slow, inaccessible or missing.
export async function readWorkspace<T>(folders: string[], read: (root: string) => Promise<T>, signal: AbortSignal) {
  const results: ({ root: string; data: T } | { root: string; error: unknown; data?: never })[] = [];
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
