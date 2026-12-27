import type { DirectoryWorkspace, GraphLocation, WorkspaceGraph, WorkspaceRelation } from '@quiai/loom-protocol';
import { ArrowRight, Network, Search } from 'lucide-react';
import { useState } from 'react';
import { historyBridge } from '@/bridge/history';
import { Badge, Button, Card, StateBanner } from '@/components/ui/primitives';
import { Input } from '@/components/ui/input';

const kinds = { call: '调用', import: '导入', export: '转出', dependency: '依赖声明' } as const;
type Kind = WorkspaceRelation['kind'];

function Results({ graph }: { graph: WorkspaceGraph }) {
  const [filter, setFilter] = useState('');
  const [kind, setKind] = useState<Kind | ''>('');
  const [repo, setRepo] = useState('');
  const [limit, setLimit] = useState(50);
  const { repositories, relations, issues } = graph;
  const needle = filter.trim().toLowerCase();
  const relevant = relations.filter(({ from, to, specifier }) =>
    (!repo || from.repo === Number(repo) || to.repo === Number(repo)) &&
    (!needle || [from.symbol, to.symbol, from.file, to.file, specifier, repositories[from.repo].name, repositories[to.repo].name]
      .some(value => value?.toLowerCase().includes(needle))));
  const visible = kind ? relevant.filter(edge => edge.kind === kind) : relevant;
  const endpoint = (point: GraphLocation) => (
    <div className="min-w-0 flex-1" title={repositories[point.repo].root}>
      <div className="break-all font-medium">
        {repositories[point.repo].name}
        {point.symbol && <span className="ml-2 font-mono text-[var(--ok-fg)]">{point.symbol}</span>}
      </div>
      <div className="mt-0.5 break-all font-mono text-[var(--fg-muted)]">{point.file}:{point.line}</div>
    </div>
  );
  return <>
    {graph.incomplete && <details className="break-all text-[var(--danger-fg)]">
      <summary className="cursor-pointer">分析不完整 · {issues.length} 项待核对</summary>
      {issues.map(issue => <p key={issue}>{issue}</p>)}
    </details>}
    <div className="flex flex-wrap items-center gap-2">
      <select className="h-8 max-w-[45%] rounded-md border bg-[var(--surface)] px-2" value={repo}
        aria-label="筛选仓库" onChange={e => { setRepo(e.target.value); setLimit(50); }}>
        <option value="">全部仓库</option>
        {repositories.map((item, i) => <option value={i} key={item.root}>{item.name} · {item.files} 个文件</option>)}
      </select>
      <div className="relative min-w-40 flex-1">
        <Search className="absolute left-2.5 top-2.5 h-3.5 w-3.5 text-[var(--fg-muted)]" />
        <Input className="pl-8" aria-label="搜索跨仓关系" placeholder="搜索函数、包名或路径" value={filter}
          onChange={e => { setFilter(e.target.value); setLimit(50); }} />
      </div>
    </div>
    <div className="flex flex-wrap gap-1">
      {(['', ...Object.keys(kinds)] as (Kind | '')[]).map(key =>
        <Button key={key} size="sm" variant={key === kind ? 'secondary' : 'ghost'} aria-pressed={key === kind}
          onClick={() => { setKind(key); setLimit(50); }}>
          {key ? kinds[key] : '全部'} {key ? relevant.filter(edge => edge.kind === key).length : relevant.length}
        </Button>)}
    </div>
    {!visible.length ? <StateBanner kind="empty" message={relations.length ? '没有匹配的关系' : '未找到可静态解析的跨仓关系。'} /> :
      <div className="max-h-80 divide-y divide-[var(--border)] overflow-y-auto">
        {visible.slice(0, limit).map(({ from, to, kind, specifier }, index) =>
          <div key={index} className="flex items-center gap-3 py-2.5">
            {endpoint(from)}
            <div className="flex w-24 shrink-0 flex-col items-center gap-1" title={specifier}>
              <Badge tone={kind === 'call' ? 'ok' : 'neutral'}>{kinds[kind]}<ArrowRight className="ml-1 h-3 w-3" /></Badge>
              {specifier && <span className="max-w-full truncate font-mono text-[11px] text-[var(--fg-muted)]">{specifier}</span>}
            </div>
            {endpoint(to)}
          </div>)}
        {visible.length > limit && <Button variant="ghost" className="w-full" onClick={() => setLimit(n => n + 50)}>加载更多</Button>}
      </div>}
  </>;
}

export function WorkspaceGraphPanel({ group }: { group: DirectoryWorkspace }) {
  const [graph, setGraph] = useState<WorkspaceGraph>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function analyze() {
    setBusy(true);
    setError('');
    setGraph(undefined);
    try {
      const data = await historyBridge.request<WorkspaceGraph>({ action: 'workspace-graph', workspace: group });
      if (!Array.isArray(data?.relations)) throw new Error('未收到跨仓分析结果。');
      setGraph(data);
    } catch (err) { setError(err instanceof Error ? err.message : String(err)); }
    finally { setBusy(false); }
  }
  return <Card className="min-w-0 space-y-3 text-xs">
    <div className="flex items-center gap-2">
      <Network className="h-4 w-4 text-[var(--ok-fg)]" />
      <h2 className="mr-auto text-sm font-semibold">跨仓库关系</h2>
      <Button disabled={busy || group.folders.length < 2} onClick={() => void analyze()}>
        {busy ? '正在分析…' : graph ? '重新分析' : '分析跨仓关系'}
      </Button>
    </div>
    <p className="text-[var(--fg-muted)]">{group.folders.length < 2 ? '请在工作区添加至少两个仓库。' :
      '直接读取 JS、TS 和 Vue 脚本，按包名和导入路径追踪静态调用。无需预先建图。'}</p>
    {error && <StateBanner kind="error" message={error} />}
    {graph && <Results graph={graph} />}
  </Card>;
}
