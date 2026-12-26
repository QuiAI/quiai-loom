import { useState } from 'react';
import { FolderOpen } from 'lucide-react';
import { toast } from 'sonner';
import { bridge } from '@/bridge/tauri';
import { Button, Card } from '@/components/ui/primitives';
import { Input } from '@/components/ui/input';
import { useAppStore, usePluginDirectory } from '@/stores/useAppStore';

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
      {error && <p className="text-xs text-[var(--danger-fg)]">{error}</p>}
    </Card>
  );
}
