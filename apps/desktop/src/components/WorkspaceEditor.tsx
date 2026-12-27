import { useAppStore } from '@/stores/useAppStore';
import { useState } from 'react';
import { toast } from 'sonner';
import type { DirectoryWorkspace, DirectoryWorkspaceEdit } from '@quiai/loom-protocol';
import { Folder, FolderOpen, Folders, Pencil, Plus, RefreshCw, Search, Trash2, X } from 'lucide-react';
import { historyBridge } from '@/bridge/history';
import { bridge } from '@/bridge/tauri';
import { Button, Card, StateBanner } from '@/components/ui/primitives';
import { Input } from '@/components/ui/input';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogTitle } from '@/components/ui/dialog';
import { useWorkspaces } from '@/stores/useWorkspaces';

type Removal = Extract<DirectoryWorkspaceEdit, { op: 'delete' | 'remove' }>;

function folderName(path: string) {
  return path.split(/[\\/]/).filter(Boolean).pop() || path;
}

export function WorkspaceEditor() {
  const { groups, setGroups, loading, error, refresh } = useWorkspaces(true);
  const [selected, setSelected] = useState('');
  const [query, setQuery] = useState('');
  const [mode, setMode] = useState<'create' | 'rename' | 'view'>('view');
  const [name, setName] = useState('');
  const [draft, setDraft] = useState<string[]>([]);
  const [manual, setManual] = useState(false);
  const [paths, setPaths] = useState('');
  const [busy, setBusy] = useState(false);
  const [pending, requestConfirm] = useState<Removal | null>(null);
  const [failure, setFailure] = useState('');
  const needle = query.trim().toLowerCase();
  const visible = groups.filter(group => [group.name, ...group.folders].some(text => text.toLowerCase().includes(needle)));
  const current = visible.find(g => g.name === selected) ?? visible[0];
  const creating = mode === 'create' || !groups.length;

  function focusGroup(target: string, next: typeof mode = 'view') {
    setSelected(target);
    setMode(next);
    setName(next === 'rename' ? target : '');
    setDraft([]);
    setManual(false);
    setPaths('');
    setFailure('');
  }

  async function update(edit: DirectoryWorkspaceEdit) {
    setBusy(true);
    setFailure('');
    try {
      const result = await historyBridge.request<DirectoryWorkspace[]>({
        action: 'directory-workspaces', edit, expected: groups,
      });
      if (!Array.isArray(result)) throw new Error('未收到工作区保存结果。');
      if (edit.op === 'add') {
        const added = (result.find(group => group.name === edit.name)?.folders.length ?? 0) - current.folders.length;
        if (added > 0) toast.success(`已添加 ${added} 个目录`);
      }
      setGroups(result);
      const store = useAppStore.getState();
      for (const [id, selected] of Object.entries(store.workspaces)) {
        if (selected && !result.some(g => g.name === selected.name && JSON.stringify(g.folders) === JSON.stringify(selected.folders))) {
          void store.selectWorkspace(id);
        }
      }
      setQuery('');
      focusGroup(edit.op === 'rename' ? edit.next.trim() : edit.op === 'delete' ? '' : edit.name.trim());
    } catch (err) {
      setFailure(err instanceof Error ? err.message : String(err));
    } finally {
      requestConfirm(null);
      setBusy(false);
    }
  }

  const folders = creating ? draft : current?.folders ?? [];
  async function addFolders(pasted?: string[]) {
    setBusy(true);
    setFailure('');
    try {
      const picks = pasted ?? await bridge.pickWorkspaceDirectories(folders.at(-1));
      if (!picks.length) return;
      const fresh = [...new Set(picks)].filter(dir => !folders.includes(dir));
      if (!fresh.length) {
        toast.info('所选目录都已在工作区中');
        return;
      }
      if (creating) {
        setDraft([...draft, ...fresh]);
        if (!name.trim()) setName(folderName(fresh[0]));
        setManual(false);
        setPaths('');
      } else {
        await update({ op: 'add', name: current.name, folders: fresh });
      }
    } catch (err) {
      setFailure(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  if (loading) return <StateBanner kind="loading" message="正在读取工作区…" />;
  if (error) return <div className="space-y-2">
    <StateBanner kind="error" message={error} />
    <Button variant="outline" onClick={refresh}>重新加载</Button>
  </div>;

  const modifier = /Mac/.test(navigator.platform) ? '⌘' : 'Ctrl';
  const pasted = paths.split(/\r?\n/).map(line => line.trim()).filter(Boolean);
  const folderList = (
    <section aria-label="工作区目录" className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="mr-auto text-xs font-medium text-[var(--fg-muted)]">
          {creating ? '已选目录' : '已添加目录'} · {folders.length}
        </h3>
        <Button type="button" size="sm" variant="ghost" disabled={busy} aria-expanded={manual}
          onClick={() => { setManual(!manual); setPaths(''); setFailure(''); }}>
          {manual ? '收起输入' : '粘贴路径'}
        </Button>
        <Button type="button" variant={creating ? 'outline' : 'primary'} disabled={busy || !!pasted.length}
          onClick={() => void addFolders()}>
          <FolderOpen className="h-4 w-4" />添加目录
        </Button>
      </div>
      {manual && <div className="space-y-2">
        <textarea autoFocus aria-label="目录路径" rows={3} placeholder="粘贴绝对路径，每行一个目录"
          className="block w-full resize-y rounded-md border border-[var(--border)] bg-[var(--bg)] p-2 font-mono text-xs"
          value={paths} disabled={busy} onChange={e => setPaths(e.target.value)} />
        <Button type="button" size="sm" variant="outline" disabled={busy || !pasted.length}
          onClick={() => void addFolders(pasted)}>添加路径</Button>
      </div>}
      <p className="text-xs text-[var(--fg-muted)]">按住 {modifier} 点选多个文件夹，按住 Shift 连选。重复目录会自动跳过。</p>
      <div className="max-h-[40vh] overflow-y-auto">
        {folders.map(folder => (
          <div key={folder} className="flex items-center gap-3 border-t border-[var(--border)] py-3">
            <Folder className="h-4 w-4 shrink-0 text-[var(--ok-fg)]" />
            <div className="min-w-0 flex-1">
              <div className="break-all text-sm font-medium">{folderName(folder)}</div>
              <div className="break-all font-mono text-xs text-[var(--fg-muted)]">{folder}</div>
            </div>
            {(creating || folders.length > 1) && <Button type="button" variant="ghost" size="sm" disabled={busy}
              aria-label={(creating ? '取消选择 ' : '移除目录 ') + folder} title={creating ? '取消选择' : '移除目录'}
              onClick={() => creating ? setDraft(draft.filter(dir => dir !== folder))
                : requestConfirm({ op: 'remove', name: current.name, folder, confirmed: true })}>
              <X className="h-4 w-4" />
            </Button>}
          </div>
        ))}
      </div>
    </section>
  );

  return (
    <div className="grid min-w-0 gap-3 sm:grid-cols-[minmax(11rem,29%)_minmax(0,1fr)]">
      <Card className="min-w-0 self-start p-3">
        <div className="mb-3 flex items-center justify-between gap-1">
          <h2 className="text-sm font-semibold">工作区列表 <span className="text-xs text-[var(--fg-muted)]">{groups.length}</span></h2>
          <Button variant="ghost" size="sm" aria-label="刷新工作区" disabled={busy}
            onClick={() => { focusGroup(selected); refresh(); }}><RefreshCw className="h-3.5 w-3.5" /></Button>
        </div>
        <div className="relative mb-2">
          <Search className="pointer-events-none absolute left-2.5 top-2 h-4 w-4 text-[var(--fg-muted)]" />
          <Input className="pl-8" type="search" aria-label="搜索工作区" placeholder="搜索名称或路径"
            value={query} disabled={busy || !groups.length} onChange={e => { setQuery(e.target.value); focusGroup(''); }} />
        </div>
        <div className="max-h-[42vh] space-y-1 overflow-y-auto">
          {visible.map(group => (
            <Button key={group.name} variant="ghost" disabled={busy}
              className="h-10 w-full justify-start gap-2 px-2 aria-pressed:bg-[var(--neon-soft)] aria-pressed:text-[var(--fg)]"
              title={group.name} aria-pressed={!creating && current === group} onClick={() => focusGroup(group.name)}>
              <Folders className="h-4 w-4 shrink-0" />
              <span className="truncate">{group.name}</span>
              <span className="ml-auto text-[11px] tabular-nums text-[var(--fg-muted)]">{group.folders.length}</span>
            </Button>
          ))}
          {!visible.length && <p className="px-2 py-4 text-xs text-[var(--fg-muted)]">{groups.length ? '未找到匹配的工作区' : '暂无工作区'}</p>}
        </div>
        {!creating && <Button className="mt-3 w-full" variant="outline" disabled={busy}
          onClick={() => { setQuery(''); focusGroup('', 'create'); }}><Plus className="h-4 w-4" />新建工作区</Button>}
      </Card>

      <Card className="min-w-0 space-y-4 p-5">
        {failure && <StateBanner kind="error" message={failure} />}
        {creating || mode === 'rename' ? (
          <form className="space-y-4" onSubmit={e => {
            e.preventDefault();
            if (!busy && name.trim() && (!creating || (draft.length && !pasted.length))) void update(creating
              ? { op: 'create', name, folders: draft }
              : { op: 'rename', name: current.name, next: name });
          }}>
            <h2 className="text-base font-semibold">{creating ? '新建工作区' : '重命名工作区'}</h2>
            <label className="block space-y-2 text-xs font-medium">
              <span>工作区名称</span>
              <Input aria-label="工作区名称" placeholder="输入工作区名称" value={name} disabled={busy} onChange={e => setName(e.target.value)} />
            </label>
            {creating && folderList}
            <div className="flex flex-wrap justify-end gap-2">
              {!!groups.length && <Button type="button" variant="ghost" disabled={busy} onClick={() => focusGroup(selected)}>取消</Button>}
              <Button type="submit" disabled={busy || !name.trim() || (creating && (!draft.length || !!pasted.length))}>
                {creating ? '创建工作区' : '保存名称'}
              </Button>
            </div>
          </form>
        ) : !current ? <StateBanner kind="empty" message="请调整搜索条件，或新建工作区。" /> : <>
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="min-w-0 flex-1 break-all text-base font-semibold">{current.name}</h2>
            <Button variant="outline" size="sm" disabled={busy} onClick={() => focusGroup(current.name, 'rename')}>
              <Pencil className="h-3.5 w-3.5" />重命名
            </Button>
            <Button variant="ghost" size="sm" disabled={busy} aria-label={'移除工作区 ' + current.name}
              onClick={() => requestConfirm({ op: 'delete', name: current.name, confirmed: true })}>
              <Trash2 className="h-3.5 w-3.5" />移除工作区
            </Button>
          </div>
          {folderList}
          <p className="text-xs text-[var(--fg-muted)]">调整目录只改变快捷选项，不会修改文件、插件配置或资料权限。</p>
        </>}
      </Card>

      {pending && <Dialog open onOpenChange={open => { if (!open && !busy) requestConfirm(null); }}>
        <DialogContent>
          <DialogTitle>{pending.op === 'delete' ? '移除工作区？' : '从工作区移除目录？'}</DialogTitle>
          <DialogDescription className="break-all">
            {pending.op === 'delete' ? '移除「' + pending.name + '」及其中的全部目录快捷方式。' : pending.folder}
            不会删除磁盘文件。
          </DialogDescription>
          <DialogFooter>
            <Button variant="outline" disabled={busy} onClick={() => requestConfirm(null)}>取消</Button>
            <Button variant="destructive" disabled={busy} onClick={() => void update(pending)}>确认移除</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>}
    </div>
  );
}
