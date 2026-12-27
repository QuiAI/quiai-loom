import type { DirectoryWorkspace } from '@quiai/loom-protocol';
import { isGraphEngine } from '@/lib/graphEngines';
import { WorkspaceBatch } from '@/components/WorkspaceBatch';
import { WorkspaceGraphPanel } from '@/components/WorkspaceGraphPanel';
import { folderLabel } from '@/lib/workspaceReads';
import { WorkspacePicker } from '@/components/WorkspacePicker';
import { useEffect, useState, type ReactNode } from 'react';
import { Check, ChevronDown, Folder, FolderOpen } from 'lucide-react';
import { toast } from 'sonner';
import { historyBridge } from '@/bridge/history';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { bridge } from '@/bridge/tauri';
import { Button, Card } from '@/components/ui/primitives';
import { Input } from '@/components/ui/input';
import { useAppStore, usePluginDirectory } from '@/stores/useAppStore';

function DirectoryShortcuts({ value, disabled, onSelect }: {
  value: string;
  disabled: boolean;
  onSelect: (path: string) => void;
}) {
  const [recent, setRecent] = useState<string[]>([]);
  useEffect(() => {
    let cancelled = false;
    historyBridge.request<string[]>({ action: 'recent-directories' })
      .then(paths => { if (!cancelled && Array.isArray(paths)) setRecent(paths); })
      .catch(() => {
        // Older runtimes can still offer the currently configured directories.
        if (!cancelled) setRecent([...new Set(Object.values(useAppStore.getState().directories).filter(Boolean))]);
      });
    return () => { cancelled = true; };
  }, []);

  if (!recent.length) return null;
  return (
    <div className="flex min-w-0 items-center gap-1.5 text-xs text-[var(--fg-muted)]" role="group" aria-label="最近目录">
      <span className="shrink-0">最近目录</span>
      {recent.slice(0, 3).map(dir => (
        <Button key={dir} type="button" variant="secondary" size="sm" title={dir} aria-label={dir}
          className="h-6 min-w-0 max-w-[13rem] px-2 aria-pressed:text-[var(--neon)]"
          aria-pressed={value === dir} disabled={disabled} onClick={() => onSelect(dir)}>
          <Folder className="h-3 w-3 shrink-0" />
          <span className="truncate">{folderLabel(dir, recent)}</span>
        </Button>
      ))}
      {recent.length > 3 && (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button type="button" size="sm" variant="ghost" className="h-6 shrink-0 px-1.5" disabled={disabled}>
              全部目录<ChevronDown className="h-3 w-3" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="max-h-72 max-w-[min(36rem,80vw)] overflow-y-auto">
            {recent.map(dir => (
              <DropdownMenuItem key={dir} onSelect={() => onSelect(dir)}>
                <Check className={value === dir ? 'h-3 w-3 shrink-0 text-[var(--neon)]' : 'h-3 w-3 shrink-0 invisible'} />
                <span className="break-all font-mono">{dir}</span>
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      )}
    </div>
  );
}

export function PluginDirectory({ id, error, children }: { id: string; error?: string; children: ReactNode }) {
  const [group, setGroup] = useState<DirectoryWorkspace>();
  const saved = usePluginDirectory(id);
  const save = useAppStore(state => state.setDirectory);
  const [path, setPath] = useState(saved);
  const [busy, setBusy] = useState(false);
  function pick(dir: string) {
    setGroup(undefined);
    setPath(dir);
  }
  const picker = <WorkspacePicker value={path.trim()} disabled={busy} onSelect={pick} selected={group} onGroup={setGroup} />;

  async function change(browse: boolean) {
    setBusy(true);
    try {
      if (browse) {
        const selected = await bridge.pickWorkspaceDirectory(saved);
        if (selected) pick(selected);
      } else {
        await save(id, path.trim());
        toast.success('已保存插件目录');
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  if (group) return <>
    <Card className="min-w-0 space-y-3 p-4">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="min-w-0 flex-1 break-all text-sm font-semibold">多仓库操作</h2>
        {picker}
        <Button size="sm" variant="outline" disabled={busy} onClick={() => void change(true)}>
          <FolderOpen className="h-4 w-4" />选择目录
        </Button>
        <Button variant="ghost" size="sm" disabled={busy} onClick={() => setGroup(undefined)}>退出工作区</Button>
      </div>
      <div className="flex max-h-28 flex-wrap gap-1.5 overflow-auto">
        {group.folders.map(dir => <Button key={dir} type="button" size="sm" variant="secondary" title={dir}
          className="min-w-0 max-w-full" disabled={busy} onClick={() => pick(dir)}>
          <Folder className="h-3.5 w-3.5 shrink-0" /><span className="truncate">{folderLabel(dir, group.folders)}</span>
        </Button>)}
      </div>
      <p className="text-xs text-[var(--fg-muted)]">已选择整个工作区，点击下方操作将逐仓执行。点击目录名可切回单仓库。</p>
    </Card>
    {isGraphEngine(id) && <WorkspaceGraphPanel key={JSON.stringify(group)} group={group} />}
    <WorkspaceBatch plugin={id} group={group} />
  </>;

  return <>
    <Card className="space-y-2 p-4">
      <label htmlFor="plugin-directory" className="text-sm font-medium">插件目录</label>
      <form className="flex flex-wrap items-center gap-2" onSubmit={e => { e.preventDefault(); if (!busy) void change(false); }}>
        <Input id="plugin-directory" className="min-w-[10rem] flex-1 font-mono" value={path} disabled={busy}
          placeholder="输入项目绝对路径或选择目录" onChange={e => setPath(e.target.value)} />
        {picker}
        <Button type="button" variant="outline" size="sm" disabled={busy} onClick={() => void change(true)}>
          <FolderOpen className="h-4 w-4" />选择目录
        </Button>
        <Button type="submit" variant="primary" size="sm" disabled={busy || (!error && saved === path.trim())}>
          保存目录
        </Button>
      </form>
      <DirectoryShortcuts value={path.trim()} disabled={busy} onSelect={setPath} />
      {error && <p className="text-xs text-[var(--danger-fg)]">{error}</p>}
    </Card>
    {path.trim() === saved ? children : <div className="flex flex-wrap items-center gap-2 text-xs text-[var(--fg-muted)]">
      {path.trim() ? '保存目录后即可使用该仓库的插件功能。' : '保存后将清除插件目录。'}
      <Button size="sm" variant="ghost" disabled={busy} onClick={() => setPath(saved)}>撤销选择</Button>
    </div>}
  </>;
}
