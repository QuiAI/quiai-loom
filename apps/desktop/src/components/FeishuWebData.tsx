import { useState } from 'react';
import { ClipboardPaste, ListChecks, Loader2, RefreshCw } from 'lucide-react';
import { parseFeishuGrid, type FeishuWebTasks } from '@quiai/loom-protocol';
import { feishuAuthError, feishuBridge, type FeishuTable } from '@/bridge/feishu';
import { Badge, Button, Card, StateBanner } from '@/components/ui/primitives';
import { Input } from '@/components/ui/input';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogTitle } from '@/components/ui/dialog';

export function PasteWebGrid({ onRead }: { onRead: (table: FeishuTable) => void }) {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState('');
  const [header, setHeader] = useState(true);
  const [error, setError] = useState('');
  const close = () => {
    setOpen(false);
    setText('');
    setError('');
  };
  return <>
    <Button size="sm" variant="ghost" onClick={() => setOpen(true)}>
      <ClipboardPaste className="h-3.5 w-3.5" />粘贴选区
    </Button>
    <Dialog open={open} onOpenChange={visible => { if (!visible) close(); }}>
      <DialogContent>
        <DialogTitle>粘贴多维表格选区</DialogTitle>
        <DialogDescription>从有复制权限的表格中复制单元格，在下方粘贴。数据仅用于本页预览。</DialogDescription>
        <textarea aria-label="表格选区" value={text} rows={7} onChange={e => setText(e.target.value)}
          className="w-full resize-y rounded-md border border-[var(--border)] bg-[var(--bg)] p-2 font-mono text-xs" />
        <label className="flex items-center gap-2 text-xs">
          <input type="checkbox" checked={header} onChange={e => setHeader(e.target.checked)} />第一行是表头
        </label>
        {error && <StateBanner kind="error" message={error} />}
        <DialogFooter>
          <Button variant="outline" onClick={close}>取消</Button>
          <Button disabled={!text.trim()} onClick={() => {
            try {
              onRead(parseFeishuGrid(text, '已粘贴的选区', header ? undefined : []));
              close();
            } catch (e) { setError(feishuAuthError(e)); }
          }}>查看选区</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  </>;
}

const states = { open: '进行中', completed: '已完成', unknown: '状态未知' };
export function FeishuWebTasksPanel({ onExpired }: { onExpired: (message: string) => void }) {
  const [url, setUrl] = useState('');
  const [result, setResult] = useState<FeishuWebTasks>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [filter, setFilter] = useState<keyof typeof states | ''>('');
  const [search, setSearch] = useState('');
  const tasks = result?.tasks ?? [];
  const query = search.trim().toLowerCase();
  const visible = tasks.filter(task => (!filter || task.status === filter) &&
    (!query || [task.title, task.description, task.assignee].some(s => s?.toLowerCase().includes(query))));
  async function load() {
    if (busy) return;
    setBusy(true);
    setError('');
    setResult(undefined);
    setFilter('');
    setSearch('');
    try {
      setResult(await feishuBridge.readWebTasks(url.trim()));
    } catch (err) {
      const message = feishuAuthError(err);
      setError(message);
      if (message.includes('会话已失效')) onExpired(message);
    } finally { setBusy(false); }
  }
  return <Card className="space-y-3 p-4" aria-label="飞书网页任务">
    <div className="flex items-center gap-2">
      <ListChecks className="h-4 w-4" />
      <h2 className="mr-auto text-sm font-medium">飞书任务</h2>
      <Badge tone="neutral">网页只读</Badge>
      <Button variant="outline" size="sm" disabled={busy} onClick={() => void load()}>
        {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="h-3.5 w-3.5" />}
        {busy ? '正在读取…' : result ? '刷新任务' : '读取任务'}
      </Button>
    </div>
    <Input aria-label="任务清单链接" placeholder="默认读取飞书网页版任务，也可粘贴任务清单链接" disabled={busy}
      value={url} onChange={e => { setUrl(e.target.value); setResult(undefined); setError(''); }} />
    {error && <StateBanner kind="error" message={error} />}
    {result && <>
      <div className="flex flex-wrap items-center gap-1">
        {(['', 'open', 'completed', 'unknown'] as const).map(key =>
          (key !== 'unknown' || tasks.some(t => t.status === key)) &&
          <Button key={key} size="sm" variant={filter === key ? 'secondary' : 'ghost'} aria-pressed={filter === key}
            onClick={() => setFilter(key)}>{key ? states[key] : '全部'} {key ? tasks.filter(t => t.status === key).length : tasks.length}</Button>)}
        <Input className="ml-auto max-w-52" placeholder="搜索任务或负责人" value={search} onChange={e => setSearch(e.target.value)} />
      </div>
      {result.warnings.map((message, index) => <p className="text-xs text-[var(--fg-muted)]" key={index}>{message}</p>)}
      {!visible.length && <StateBanner kind="empty" message={tasks.length ? '没有匹配的任务' : '当前网页列表暂无任务'} />}
      <ul className="max-h-96 divide-y divide-[var(--border)] overflow-y-auto text-xs">
        {visible.map((task, index) => <li key={index} className="flex items-start gap-3 py-3">
          <Badge tone={task.status === 'completed' ? 'ok' : 'neutral'}>{states[task.status]}</Badge>
          <div className="min-w-0 flex-1 space-y-1 break-words">
            <p className="font-medium">{task.title}</p>
            {task.description && <p className="whitespace-pre-wrap text-[var(--fg-muted)]">{task.description}</p>}
          </div>
          <span className="max-w-40 break-words text-right text-[var(--fg-muted)]">{[task.assignee, task.due].filter(Boolean).join(' · ')}</span>
        </li>)}
      </ul>
    </>}
  </Card>;
}
