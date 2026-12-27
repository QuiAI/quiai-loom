import type { DirectoryWorkspace } from '@quiai/loom-protocol';
import { useState } from 'react';
import { Check, ChevronDown, Folders } from 'lucide-react';
import { useWorkspaces } from '@/stores/useWorkspaces';
import { Button, StateBanner } from '@/components/ui/primitives';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';

export function WorkspacePicker({
  selected,
  onGroup,
  fallback,
  onClear,
  disabled,
}: {
  selected?: DirectoryWorkspace;
  onGroup: (group: DirectoryWorkspace) => void;
  fallback?: string;
  onClear?: () => void;
  disabled?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const { groups, loading, error } = useWorkspaces(open);
  return (
    <DropdownMenu open={open} onOpenChange={setOpen}>
      <DropdownMenuTrigger asChild>
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={disabled}
          aria-label="选择工作区"
          title={selected?.name}
        >
          <Folders className="size-4" />
          <span className="max-w-60 truncate">{selected?.name ?? fallback ?? '选择工作区'}</span>
          <ChevronDown className="size-3" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="start"
        collisionPadding={12}
        className="max-h-[45vh] w-56 overflow-y-auto bg-[var(--bg)]"
      >
        {onClear && fallback && (
          <DropdownMenuItem onSelect={onClear}>
            {fallback}
            {!selected && <Check className="ml-auto size-4" />}
          </DropdownMenuItem>
        )}
        {loading ? (
          <StateBanner kind="loading" message="正在读取工作区…" />
        ) : error ? (
          <StateBanner kind="error" message="无法读取工作区，请在设置中检查。" />
        ) : !groups.length ? (
          <a className="block p-2 text-xs text-[var(--ok-fg)]" href="#/settings?tab=workspaces">
            前往设置添加工作区
          </a>
        ) : (
          groups.map((group) => (
            <DropdownMenuItem key={group.name} textValue={group.name} onSelect={() => onGroup(group)}>
              <span className="break-all">{group.name}</span>
              {selected?.name === group.name && <Check className="ml-auto size-4 shrink-0 text-[var(--ok-fg)]" />}
            </DropdownMenuItem>
          ))
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
