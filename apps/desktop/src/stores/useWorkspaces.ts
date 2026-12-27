import { useEffect, useState } from 'react';
import type { DirectoryWorkspace } from '@quiai/loom-protocol';
import { historyBridge } from '@/bridge/history';

export function useWorkspaces(open: boolean, monitor = false) {
  const [groups, setGroups] = useState<(DirectoryWorkspace & { service?: string })[]>([]);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setLoading(true);
    setError('');
    historyBridge
      .request<(DirectoryWorkspace & { service?: string })[]>({
        action: monitor ? 'monitored-workspaces' : 'directory-workspaces',
      })
      .then((result) => {
        if (!Array.isArray(result)) throw new Error('无法读取工作区，请检查工具链版本。');
        if (!cancelled) setGroups(result);
      })
      .catch((err) => {
        if (!cancelled) setError(err instanceof Error ? err.message : String(err));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [open, revision, monitor]);
  return { groups, setGroups, loading, error, refresh: () => setRevision((v) => v + 1) };
}
