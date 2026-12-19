import { useState } from 'react';
import { pluginsBridge } from '@/bridge/plugins';
import { Button, Card, StateBanner } from '@/components/ui/primitives';
import { Input } from '@/components/ui/input';

const actions = {
  status: '索引状态', build: '全量建图', sync: '增量更新',
  query: '搜索符号', callers: '上游调用', callees: '下游调用', impact: '两层影响范围',
};
type Action = keyof typeof actions;
type Hit = {
  filePath: string;
  startLine: number;
  name: string;
  kind: string;
  relationships?: string[];
  lines?: number[];
};
type Result =
  | { built: false }
  | { built: true; stale: boolean; fileCount: number; nodeCount: number; edgeCount: number }
  | { action: Action; symbol: string; items: Hit[]; limit?: number };

export function CodeGraphPanel({ projectRoot }: { projectRoot: string }) {
  const [symbol, setSymbol] = useState('');
  const [pending, setPending] = useState<Action>();
  const [result, setResult] = useState<Result>();
  const [error, setError] = useState('');

  const run = async (action: Action, target?: string) => {
    setPending(action);
    setError('');
    setResult(undefined);
    try {
      const args = target ? [action, target.trim()] : [action];
      setResult(await pluginsBridge.pluginData<Result>(projectRoot, 'codegraph', { args }));
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setPending(undefined);
    }
  };

  return (
    <Card className="space-y-3 p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-sm font-semibold">代码图谱</h2>
        <div className="flex gap-2">
          {(['status', 'build', 'sync'] as const).map(action => (
            <Button key={action} size="sm" variant="outline" disabled={!!pending} onClick={() => void run(action)}>
              {actions[action]}
            </Button>
          ))}
        </div>
      </div>
      <p className="text-xs text-[var(--fg-muted)]">首次使用请全量建图，修改代码后可增量更新。索引保存在工作区外，静态分析结果请对照源码核实。</p>
      <form className="flex flex-wrap items-center gap-2" onSubmit={e => {
        e.preventDefault();
        if (!pending && symbol.trim()) void run('query', symbol);
      }}>
        <Input className="min-w-40 flex-1" aria-label="代码符号" placeholder="输入函数、类或组件名" maxLength={256}
          value={symbol} onChange={e => setSymbol(e.target.value)} />
        {(['query', 'callers', 'callees', 'impact'] as const).map(action => (
          <Button key={action} type="button" size="sm" variant={action === 'query' ? 'primary' : 'outline'}
            disabled={!!pending || !symbol.trim()} onClick={() => void run(action, symbol)}>
            {actions[action]}
          </Button>
        ))}
      </form>
      {pending && <StateBanner kind="loading" message={actions[pending] + '…'} />}
      {error && <StateBanner kind="error" message={error} />}
      {result && ('built' in result ? (
        !result.built ? <StateBanner kind="empty" message="当前工作区还没有索引" /> :
          <div className="text-xs">
            {result.stale ? '源码已变化，请同步' : '索引已就绪'} · {result.fileCount} 个文件 · {result.nodeCount} 个节点 · {result.edgeCount} 条关系
          </div>
      ) : (
        <div className="space-y-2 text-xs">
          <div>{actions[result.action]} · {result.symbol} · {result.items.length} 条{result.limit ? `（上限 ${result.limit}）` : ''}</div>
          <div className="max-h-80 divide-y divide-[var(--border)] overflow-auto">
            {result.items.map((hit, i) => (
              <div key={i} className="space-y-1 py-2">
                <div className="font-medium">{hit.name} · {hit.kind} {hit.relationships?.join(' / ')}</div>
                <div className="break-all font-mono text-[var(--fg-muted)]">
                  {hit.filePath}:{hit.startLine}
                  {hit.lines?.length ? ` · 引用行 ${hit.lines.join(', ')}` : ''}
                </div>
              </div>
            ))}
          </div>
        </div>
      ))}
    </Card>
  );
}
