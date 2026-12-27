import { folderLabel } from '@/lib/workspaceReads';
import type { DirectoryWorkspace } from '@quiai/loom-protocol';
import { WorkspaceSummary, type SummaryArea } from './WorkspaceSummary';
import { WorkspaceBatch } from '@/components/WorkspaceBatch';
import { Fragment, useState, type ReactNode } from 'react';
import { Check, ChevronDown, Folder, FolderOpen, Folders } from 'lucide-react';
import { toast } from 'sonner';
import { useWorkspaces } from '@/stores/useWorkspaces';
import { bridge } from '@/bridge/tauri';
import { Button, StateBanner } from '@/components/ui/primitives';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { usePluginDirectory } from '@/stores/useAppStore';

export function WorkspacePicker({ value, onSelect, disabled, selected, onGroup }: {
  selected?: DirectoryWorkspace; onGroup: (group: DirectoryWorkspace) => void;
  value: string; onSelect: (dir: string) => void; disabled?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const { groups, loading, error } = useWorkspaces(open);
  return (
    <DropdownMenu open={open} onOpenChange={setOpen}>
      <DropdownMenuTrigger asChild>
        <Button type="button" variant="outline" size="sm" disabled={disabled} aria-label="选择工作区" aria-description={selected && `${selected.name}，全部 ${selected.folders.length} 个目录`} title={selected?.name}>
          <Folders className="h-4 w-4" /><span className="max-w-60 truncate">{selected ? `${selected.name} · 全部 ${selected.folders.length} 个目录` : '选择工作区'}</span><ChevronDown className="h-3 w-3" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" collisionPadding={12} className="w-[min(24rem,85vw)] bg-[var(--bg)]">
        <div className="max-h-[min(19rem,45vh)] overflow-y-auto">
          {loading ? <StateBanner kind="loading" message="正在读取工作区…" />
            : error ? <StateBanner kind="error" message={error} />
            : !groups.length ? <p className="p-2 text-xs text-[var(--fg-muted)]">请在「设置 → 工作区」添加目录。</p>
            : groups.map(group => (
              <div role="group" key={group.name} aria-label={group.name}>
                <DropdownMenuItem textValue={group.name} aria-label={'选择整个工作区 ' + group.name}
                  className="my-1 cursor-pointer gap-2 border border-[var(--neon-border)] bg-[var(--neon-soft)] py-2 font-semibold data-[highlighted]:border-[var(--neon)]" onSelect={() => onGroup(group)}>
                  <Folders className="h-4 w-4 shrink-0 text-[var(--ok-fg)]" />
                  <span className="truncate">{group.name}</span>
                  <span className="ml-auto shrink-0 text-[11px] font-normal text-[var(--fg-muted)]">选择全部 · {group.folders.length} 个目录</span>
                  {selected?.name === group.name && <Check className="h-4 w-4 shrink-0 text-[var(--neon)]" />}
                </DropdownMenuItem>
                <div className="mb-2 ml-4 border-l border-[var(--border-strong)] pl-1">
                  {group.folders.map(folder => <DropdownMenuItem key={folder} aria-label={folder} title={folder}
                    textValue={folderLabel(folder, group.folders)} onSelect={() => onSelect(folder)}>
                    {!selected && value === folder ? <Check className="h-4 w-4 shrink-0 text-[var(--neon)]" /> : <Folder className="h-4 w-4 shrink-0 text-[var(--fg-muted)]" />}
                    <span className="truncate">{folderLabel(folder, group.folders)}</span>
                  </DropdownMenuItem>)}
                </div>
              </div>
            ))}
        </div>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

// Page-local overrides are discarded on navigation. Remount the child so requests,
// edits and confirmations from the previous directory cannot target the next one.
export function DirectoryScope({ area, plugin, choices, children, placeholder = '未选择项目目录' }: {
  area: SummaryArea | 'git' | 'sources'; plugin?: string; choices?: string[]; placeholder?: string; children: (root: string, group?: DirectoryWorkspace) => ReactNode;
}) {
  const saved = usePluginDirectory(plugin || '') || choices?.[0] || '';
  const [group, setGroup] = useState<DirectoryWorkspace>();
  const [override, setOverride] = useState<string>();
  const [busy, setBusy] = useState(false);
  const root = override ?? saved;
  async function select(folder?: string) {
    setBusy(true);
    try {
      const dir = folder ? await bridge.validateDirectory(folder) : await bridge.pickWorkspaceDirectory(root);
      if (dir) { setGroup(undefined); setOverride(dir); }
    } catch (err) { toast.error(err instanceof Error ? err.message : String(err)); }
    finally { setBusy(false); }
  }
  return <>
    <div className="mb-3 flex min-w-0 shrink-0 flex-wrap items-center gap-2 text-xs">
      <WorkspacePicker value={root} disabled={busy} selected={group} onGroup={setGroup} onSelect={dir => void select(dir)} />
      <Button size="sm" variant="outline" disabled={busy} onClick={() => void select()}>
        <FolderOpen className="h-4 w-4" />选择目录
      </Button>
      {group ? <div role="group" aria-label="工作区仓库" className="order-last flex max-h-28 w-full flex-wrap gap-1.5 overflow-y-auto">
        {group.folders.map(dir => <Button key={dir} type="button" size="sm" variant="secondary" title={dir}
          className="h-7 min-w-0 max-w-full" disabled={busy} onClick={() => void select(dir)}>
          <Folder className="size-3.5 shrink-0" /><span className="truncate">{folderLabel(dir, group.folders)}</span>
        </Button>)}
      </div> : choices && root ? (
        <select aria-label="监控目录" className="min-w-0 flex-1 rounded-md border bg-[var(--surface)] p-2 text-xs"
          value={root} disabled={busy} onChange={event => void select(event.target.value)}>
          {!choices.includes(root) && <option value={root}>{root}</option>}
          {choices.map(dir => <option key={dir} value={dir}>{dir}</option>)}
        </select>
      ) : (
        <span className="min-w-0 flex-1 truncate text-[var(--fg-muted)]" title={root}>
          {root || placeholder}
        </span>
      )}
      {(group || override !== undefined) && <Button size="sm" variant="ghost" disabled={busy} onClick={() => { setGroup(undefined); setOverride(undefined); }}>重置</Button>}
    </div>
    <Fragment key={JSON.stringify([area, group ?? root])}>
      {!group ? children(root) : area === 'git' ? <WorkspaceBatch group={group} plugin="git-safety" />
        : area === 'sources' ? children('', group)
        : <WorkspaceSummary area={area} group={group} onSelect={dir => void select(dir)} />}
    </Fragment>
  </>;
}
