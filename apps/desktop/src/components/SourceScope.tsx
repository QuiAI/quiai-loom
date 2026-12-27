import type { DirectoryWorkspace } from '@quiai/loom-protocol';
import { useEffect, useState, type ReactNode } from 'react';
import { historyBridge } from '@/bridge/history';
import { WorkspacePicker } from '@/components/WorkspacePicker';
import { Button, StateBanner } from '@/components/ui/primitives';

export type SourceWorkspace = { name: string; legacyRoots: string[] };
type Content = (root: string, workspace?: SourceWorkspace) => ReactNode;
type Resolution = { root: string; workspace: SourceWorkspace } | 'loading' | 'failed';

export function SourceScope({ children }: { children: Content }) {
  const [group, setGroup] = useState<DirectoryWorkspace>();
  return (
    <>
      <div className="mb-3 flex shrink-0">
        <WorkspacePicker
          selected={group}
          onGroup={setGroup}
          fallback="全局资料"
          onClear={() => setGroup(undefined)}
        />
      </div>
      {group ? (
        <WorkspaceSources key={JSON.stringify(group)} group={group}>
          {children}
        </WorkspaceSources>
      ) : (
        children('')
      )}
    </>
  );
}

// Changing the selection unmounts the previous form, including any pending confirmation.
// Only an explicit global selection may render children with an empty root.
function WorkspaceSources({ group, children }: { group: DirectoryWorkspace; children: Content }) {
  const [resolved, setResolved] = useState<Resolution>('loading');
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let cancelled = false;
    setResolved('loading');
    historyBridge
      .request<{ root: string; legacyRoots: string[] }>({ action: 'source-workspace', workspace: group })
      .then(({ root, legacyRoots }) => {
        if (cancelled) return;
        if (
          typeof root !== 'string' ||
          !root.trim() ||
          group.folders.includes(root) ||
          !Array.isArray(legacyRoots) ||
          legacyRoots.some((dir) => !group.folders.includes(dir))
        ) {
          setResolved('failed');
          return;
        }
        setResolved({ root, workspace: { name: group.name, legacyRoots: [...new Set(legacyRoots)] } });
      })
      .catch(() => {
        if (!cancelled) setResolved('failed');
      });
    return () => {
      cancelled = true;
    };
  }, [group, attempt]);

  if (resolved === 'failed')
    return (
      <div className="flex items-center gap-2">
        <StateBanner kind="error" message="无法打开工作区资料，请重试或重新选择工作区。" />
        <Button size="sm" variant="outline" onClick={() => setAttempt((n) => n + 1)}>
          重试
        </Button>
      </div>
    );
  if (resolved === 'loading') return <StateBanner kind="loading" message="正在打开工作区资料…" />;
  return children(resolved.root, resolved.workspace);
}
