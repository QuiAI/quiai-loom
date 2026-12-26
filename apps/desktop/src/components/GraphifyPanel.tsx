import { useState } from 'react';
import { pluginsBridge } from '@/bridge/plugins';
import { Button, Card, StateBanner } from '@/components/ui/primitives';

const actions = { status: '图谱状态', build: '构建 / 更新图谱', 'god-nodes': '查看关键节点' };
type Action = keyof typeof actions;
type Summary = { builtAt: string | null; nodes: number; edges: number; diagnostics?: string[] };
type Hit = { node: { id: string; label?: string; source_file?: string; source_location?: string }; degree: number };

export function GraphifyPanel({ projectRoot }: { projectRoot: string }) {
  const [pending, setPending] = useState<Action>();
  const [result, setResult] = useState<Summary | Hit[]>();
  const [error, setError] = useState('');

  async function run(action: Action) {
    setPending(action);
    setError('');
    setResult(undefined);
    try {
      const request = async (name: Action) => {
        const data = await pluginsBridge.pluginData<{ ok: boolean; result: Summary | Hit[] }>(projectRoot, 'graphify', { args: [name] });
        if (!data.ok || !data.result) throw new Error('未收到有效的 Graphify 结果，请重试。');
        return data.result;
      };
      if (action === 'god-nodes') {
        const status = await request('status');
        if (!Array.isArray(status) && !status.builtAt) return setResult(status);
      }
      setResult(await request(action));
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally { setPending(undefined); }
  }

  return (
    <Card className="space-y-3 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-sm font-semibold">建图与查询</h2>
        <div className="flex flex-wrap gap-2">
          {(Object.keys(actions) as Action[]).map(action => (
            <Button key={action} size="sm" variant={action === 'build' ? 'primary' : 'outline'}
              disabled={!!pending} onClick={() => void run(action)}>{actions[action]}</Button>
          ))}
        </div>
      </div>
      <p className="text-[var(--fg-muted)]">关键节点按连接数排序，最多显示 10 项。查询读取上次建图结果，修改源码后请更新图谱。</p>
      {pending && <StateBanner kind="loading" message={actions[pending] + '…'} />}
      {error && <StateBanner kind="error" message={error} />}
      {result && (Array.isArray(result) ? (
        result.length === 0 ? <StateBanner kind="empty" message="图谱中没有节点" /> :
          result.map(({ node, degree }) => (
            <div key={node.id} className="flex justify-between gap-3 break-all border-t border-[var(--border)] pt-2">
              <span>{node.label || node.id} · {node.source_file} {node.source_location}</span>
              <span className="shrink-0">{degree} 条连接</span>
            </div>
          ))
      ) : result.builtAt ? (
        <div className="space-y-1">
          <div>{result.nodes} 个节点 · {result.edges} 条关系 · {new Date(result.builtAt).toLocaleString()}</div>
          {result.diagnostics?.map((line, i) => <div key={i} className="break-all text-[var(--fg-muted)]">{line}</div>)}
        </div>
      ) : <StateBanner kind="empty" message="当前项目目录还没有图谱，请先构建图谱。" />)}
    </Card>
  );
}
