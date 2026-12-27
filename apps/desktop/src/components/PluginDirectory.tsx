import { type ReactNode, useState } from 'react';
import type { DirectoryWorkspace } from '@quiai/loom-protocol';
import { historyBridge } from '@/bridge/history';
import { isGraphEngine } from '@/lib/graphEngines';
import { directoryKey } from '@/lib/pluginDirectories';
import { WorkspaceBatch } from './WorkspaceBatch';
import { WorkspaceGraphPanel } from './WorkspaceGraphPanel';
import { WorkspacePicker } from './WorkspacePicker';
import { StateBanner } from './ui/primitives';
import { useAppStore } from '@/stores/useAppStore';

export function PluginDirectory({ id, error, children }: { id: string; error?: string; children: ReactNode }) {
  const group = useAppStore((state) => state.workspaces[directoryKey(id)]);
  const choose = useAppStore((state) => state.selectWorkspace);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const graph = isGraphEngine(id);
  const required = graph || id === 'git-safety';
  async function change(next?: DirectoryWorkspace) {
    setFailed(false);
    setBusy(true);
    try {
      const service =
        next && id === 'dbhub'
          ? await historyBridge.request<{ root: string }>({ action: 'source-workspace', workspace: next })
          : undefined;
      if (next && id === 'dbhub' && !service?.root) throw new Error();
      await choose(id, next, service?.root);
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <div>
        <WorkspacePicker
          selected={group}
          onGroup={change}
          disabled={busy}
          fallback={required ? undefined : '全局'}
          onClear={required ? undefined : () => void change()}
        />
      </div>
      {busy ? (
        <StateBanner kind="loading" message="正在切换工作区…" />
      ) : failed ? (
        <StateBanner kind="error" message="无法打开工作区，请重新选择。" />
      ) : !group && required ? (
        <StateBanner kind="empty" message={graph ? '选择工作区即可浏览文件和调用关系。' : '请选择工作区。'} />
      ) : (
        <>
          {group && graph && <WorkspaceGraphPanel key={JSON.stringify(group)} group={group} />}
          {group &&
            id !== 'dbhub' &&
            (group.folders.length > 1 || id === 'git-safety') &&
            (graph ? (
              <details>
                <summary className="cursor-pointer text-sm">高级工具 · 索引和符号查询</summary>
                <WorkspaceBatch plugin={id} group={group} />
              </details>
            ) : (
              <WorkspaceBatch plugin={id} group={group} />
            ))}
          {error ? (
            <StateBanner kind="error" message="工作区插件状态不可用，请在设置中检查。" />
          ) : graph && children ? (
            <details>
              <summary className="cursor-pointer text-sm">高级工具 · 图谱引擎和索引</summary>
              {children}
            </details>
          ) : (
            children
          )}
        </>
      )}
    </>
  );
}
