import { useEffect, useState } from 'react';
import { Check, ChevronDown, Folder, FolderOpen } from 'lucide-react';
import { toast } from 'sonner';
import { historyBridge } from '@/bridge/history';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { bridge } from '@/bridge/tauri';
import { Button, Card } from '@/components/ui/primitives';
import { Input } from '@/components/ui/input';
import { useAppStore, usePluginDirectory } from '@/stores/useAppStore';

function directoryLabel(dir: string, paths: string[]) {
  // Show just enough parent folders to distinguish repositories with the same name.
  const parts = dir.split(/[\\/]/);
  const separator = dir.includes('\\') ? '\\' : '/';
  let label = parts.pop() || dir;
  while (parts.length && paths.some(other => other !== dir && other.endsWith(separator + label))) {
    label = parts.pop() + separator + label;
  }
  return label;
}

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
          <span className="truncate">{directoryLabel(dir, recent)}</span>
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

export function PluginDirectory({ id, error }: { id: string; error?: string }) {
  const saved = usePluginDirectory(id);
  const save = useAppStore(state => state.setDirectory);
  const [path, setPath] = useState(saved);
  const [busy, setBusy] = useState(false);

  async function change(browse: boolean) {
    setBusy(true);
    try {
      if (browse) {
        const selected = await bridge.pickWorkspaceDirectory(saved);
        if (selected) setPath(selected);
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

  return (
    <Card className="space-y-2 p-4">
      <label htmlFor="plugin-directory" className="text-sm font-medium">插件目录</label>
      <form className="flex items-center gap-2" onSubmit={e => { e.preventDefault(); if (!busy) void change(false); }}>
        <Input id="plugin-directory" className="min-w-0 flex-1 font-mono" value={path} disabled={busy}
          placeholder="输入项目绝对路径或选择目录" onChange={e => setPath(e.target.value)} />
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
  );
}
