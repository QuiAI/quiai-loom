import type { DirectoryWorkspace, GraphLocation, WorkspaceGraph, WorkspaceRelation } from '@quiai/loom-protocol';
import { ArrowRight, Focus, Minus, Plus, RefreshCw, Search, X } from 'lucide-react';
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { historyBridge } from '@/bridge/history';
import { Button, StateBanner } from '@/components/ui/primitives';
import { Input } from '@/components/ui/input';
import { crosses, fileId, filename, starMap } from '@/lib/starMap';

const kinds = { call: '调用', import: '导入', export: '转出', dependency: '依赖' } as const;
const initialView = { x: 0, y: 0, k: 1 };
const label = (p: GraphLocation) => [p.symbol, filename(p.file) + ':' + p.line].filter(Boolean).join(' · ');

function StarField({ graph }: { graph: WorkspaceGraph }) {
  const uid = useId();
  const [filter, setFilter] = useState('');
  const [kind, setKind] = useState('');
  const [crossOnly, setCrossOnly] = useState(false);
  const [selected, select] = useState('');
  const [hover, setHover] = useState('');
  const [view, setView] = useState(initialView);
  const [limit, setLimit] = useState(25);
  const drag = useRef<{ x: number; y: number; dx: number; dy: number; scale: number } | null>(null);
  const { nodes, links, relations, total } = useMemo(
    () => starMap(graph, filter, kind, crossOnly),
    [graph, filter, kind, crossOnly],
  );
  const focus = hover || selected;
  const neighbors = new Set([focus]);
  if (focus)
    for (const { a, b } of links) {
      if (a.id === focus) neighbors.add(b.id);
      if (b.id === focus) neighbors.add(a.id);
    }
  function reset() {
    setView(initialView);
    select('');
    setHover('');
    setLimit(25);
  }
  function zoom(amount: number) {
    setView((v) => ({ ...v, k: Math.min(6, Math.max(0.55, v.k * amount)) }));
  }
  const shown = useMemo(
    () =>
      selected ? relations.filter((e) => fileId(e.from) === selected || fileId(e.to) === selected) : relations,
    [relations, selected],
  );
  const labels: { x: number; y: number; text: string; half: number }[] = [];
  for (const n of [...nodes].sort((a, b) => Number(b.id === focus) - Number(a.id === focus))) {
    if (labels.length >= 10 * view.k || (focus && !neighbors.has(n.id))) continue;
    if (!n.degree && nodes.length > 10 && !focus) continue;
    const text = n.label.length > 23 ? n.label.slice(0, 20) + '…' : n.label;
    const half = (text.length * 3.7 + 7) / view.k;
    for (const dy of [1, -1]) {
      const y = n.y + dy * (11 + 10 / view.k);
      if (labels.some((l) => Math.abs(l.x - n.x) < half + l.half && Math.abs(l.y - y) * view.k < 20)) continue;
      if (
        focus !== n.id &&
        nodes.some(
          (other) => other !== n && Math.abs(n.x - other.x) < half + 6 && Math.abs(y - other.y) < 8 + 8 / view.k,
        )
      )
        continue;
      labels.push({ x: n.x, y, text, half });
      break;
    }
  }
  return (
    <>
      <div className="flex flex-wrap items-center gap-1 px-3 pb-3">
        <div className="relative mr-2 min-w-44 flex-1">
          <Search className="absolute left-2.5 top-2.5 size-3.5 text-[var(--fg-muted)]" />
          <Input
            className="pl-8"
            aria-label="搜索星图"
            placeholder="搜索文件、函数或组件"
            value={filter}
            onChange={(e) => {
              setFilter(e.target.value);
              reset();
            }}
          />
        </div>
        {Object.entries({ '': '全部', ...kinds }).map(([k, name]) => (
          <Button
            key={k}
            size="sm"
            aria-pressed={k === kind}
            variant={k === kind ? 'secondary' : 'ghost'}
            onClick={() => {
              setKind(k);
              reset();
            }}
          >
            {name}
          </Button>
        ))}
        {graph.repositories.length > 1 && (
          <Button
            size="sm"
            variant={crossOnly ? 'primary' : 'outline'}
            aria-pressed={crossOnly}
            onClick={() => {
              setCrossOnly(!crossOnly);
              reset();
            }}
          >
            只看跨仓
          </Button>
        )}
      </div>
      <div className="relative isolate overflow-hidden border-y border-[var(--border)] bg-[#070f19] text-slate-200">
        <svg
          viewBox="-430 -235 860 470"
          aria-label="代码关系星图"
          className="block h-[clamp(330px,51vh,670px)] w-full touch-none select-none cursor-grab active:cursor-grabbing"
          onPointerDown={(e) => {
            if (e.button !== 0 || (e.target as Element).closest('[role=button]')) return;
            const rect = e.currentTarget.getBoundingClientRect();
            drag.current = {
              x: e.clientX,
              y: e.clientY,
              dx: view.x,
              dy: view.y,
              scale: Math.max(860 / rect.width, 470 / rect.height),
            };
            e.currentTarget.setPointerCapture(e.pointerId);
          }}
          onPointerMove={(e) => {
            const d = drag.current;
            if (d)
              setView((v) => ({
                ...v,
                x: d.dx + (e.clientX - d.x) * d.scale,
                y: d.dy + (e.clientY - d.y) * d.scale,
              }));
          }}
          onPointerUp={(e) => {
            const d = drag.current;
            if (d && Math.hypot(d.x - e.clientX, d.y - e.clientY) < 4) select('');
            drag.current = null;
          }}
          onLostPointerCapture={() => {
            drag.current = null;
          }}
        >
          <defs>
            <radialGradient id={uid}>
              <stop stopColor="#285271" stopOpacity=".38" />
              <stop offset="1" stopColor="#10233c" stopOpacity="0" />
            </radialGradient>
          </defs>
          <ellipse rx="520" ry="318" fill={'url(#' + uid + ')'} />
          <g transform={`translate(${view.x} ${view.y}) scale(${view.k})`}>
            {links.map(({ a, b, count }, i) => {
              const active = focus === a.id || focus === b.id;
              const cross = a.repo !== b.repo;
              return (
                <line
                  key={i}
                  x1={a.x}
                  y1={a.y}
                  x2={b.x}
                  y2={b.y}
                  stroke={cross ? '#ffc06a' : '#67d9ff'}
                  strokeWidth={active ? 2 : Math.min(2, 0.65 + Math.log2(count) * 0.22)}
                  strokeOpacity={focus ? (active ? 0.95 : 0.05) : cross ? 0.82 : 0.32}
                />
              );
            })}
            {nodes.map((n) => {
              const active = focus === n.id;
              const color = n.cross ? '#ffc06a' : n.degree > 4 ? '#59f4cc' : '#7fc7ff';
              const radius = (active ? 6 : 2.6) + Math.min(5, Math.log2(n.degree + 1) * 0.85);
              return (
                <g
                  key={n.id}
                  transform={`translate(${n.x} ${n.y})`}
                  tabIndex={0}
                  role="button"
                  aria-label={n.label}
                  className="cursor-pointer"
                  opacity={focus && !neighbors.has(n.id) ? 0.16 : 1}
                  onPointerEnter={() => setHover(n.id)}
                  onPointerLeave={() => setHover('')}
                  onFocus={() => setHover(n.id)}
                  onBlur={() => setHover('')}
                  onClick={() => {
                    select(selected === n.id ? '' : n.id);
                    setHover('');
                    setLimit(25);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      select(n.id);
                      setLimit(25);
                    }
                    if (e.key === 'Escape') reset();
                  }}
                >
                  <title>
                    {n.label} · {n.degree} 个关系端点
                  </title>
                  <circle r={radius * 3.2} fill={color} opacity=".055" pointerEvents="none" />
                  <circle r={radius * 1.8} fill={color} opacity=".17" />
                  <circle r={radius} fill={color} stroke="#fff" strokeOpacity=".64" strokeWidth=".75" />
                  {selected === n.id && <circle r={radius + 5} fill="none" stroke="white" />}
                </g>
              );
            })}
            {labels.map(({ x, y, text }, i) => (
              <text
                key={i}
                x={x}
                y={y}
                fill="#f2faff"
                stroke="#071322"
                paintOrder="stroke"
                strokeWidth={4 / view.k}
                fontSize={12 / view.k}
                textAnchor="middle"
                dominantBaseline="central"
                pointerEvents="none"
              >
                {text}
              </text>
            ))}
          </g>
        </svg>
        <div className="pointer-events-none absolute left-4 top-3 flex gap-4 text-[11px]">
          <span className="text-sky-300">● 文件</span>
          <span className="text-teal-300">● 多连接文件</span>
          <span className="text-amber-300">━ 跨仓关系</span>
        </div>
        {!nodes.length && (
          <div className="absolute inset-0 grid place-items-center text-xs">
            {filter || kind || crossOnly ? '没有匹配的关系，试试取消筛选' : '未发现可展示的 JS、TS 或 Vue 文件'}
          </div>
        )}
        <div className="absolute bottom-3 right-3 flex rounded-lg border border-white/15 bg-slate-950/80">
          {(
            [
              [Minus, '缩小', () => zoom(0.8)],
              [Focus, '复位', reset],
              [Plus, '放大', () => zoom(1.25)],
            ] as const
          ).map(([Icon, title, action]) => (
            <button
              key={title}
              type="button"
              className="rounded p-2 hover:bg-slate-700"
              onClick={action}
              title={title}
              aria-label={title}
            >
              <Icon className="size-4" />
            </button>
          ))}
        </div>
        <div className="pointer-events-none absolute bottom-4 left-4 text-[11px] text-slate-300">
          {nodes.length < total
            ? '显示 ' + nodes.length + ' / ' + total + ' 个文件，搜索可定位其余文件'
            : total + ' 个文件 · ' + relations.length + ' 条关系'}
        </div>
      </div>
      <div className="p-4">
        <div className="flex items-center gap-2 font-medium">
          {selected ? (
            <>
              {nodes.find((n) => n.id === selected)?.label} · {shown.length} 条关系
              <button aria-label="取消聚焦" onClick={reset}>
                <X className="size-4" />
              </button>
            </>
          ) : (
            '点击星点查看谁引用了它、它又依赖谁'
          )}
          <span className="ml-auto text-[var(--fg-muted)]">拖动画布平移</span>
        </div>
        {(selected || filter || crossOnly || kind) && (
          <div className="mt-2 max-h-60 divide-y divide-[var(--border)] overflow-auto">
            {shown.slice(0, limit).map(({ from, to, kind }: WorkspaceRelation, i) => (
              <div key={i} className="flex items-center gap-3 py-2">
                <span className="min-w-0 flex-1 break-all">{label(from)}</span>
                <span className="flex items-center gap-1 text-[var(--ok-fg)]">
                  {crosses(shown[i]) ? '跨仓' : ''}
                  {kinds[kind]} <ArrowRight className="size-3" />
                </span>
                <span className="min-w-0 flex-1 break-all">{label(to)}</span>
              </div>
            ))}
            {!shown.length && <p className="py-2">未发现静态关联。</p>}
            {shown.length > limit && (
              <Button variant="ghost" onClick={() => setLimit(limit + 25)}>
                加载更多
              </Button>
            )}
          </div>
        )}
      </div>
    </>
  );
}

export function WorkspaceGraphPanel({ group }: { group: DirectoryWorkspace }) {
  const [graph, setGraph] = useState<WorkspaceGraph>();
  const [revision, refresh] = useState(0);
  const [error, setError] = useState('');
  useEffect(() => {
    let cancelled = false;
    setGraph(undefined);
    setError('');
    const timer = setTimeout(() => {
      historyBridge
        .request<WorkspaceGraph>({ action: 'workspace-graph', workspace: group, overview: true })
        .then((data) => {
          if (!Array.isArray(data?.relations)) throw new Error('未收到图谱结果。');
          if (!cancelled) setGraph(data);
        })
        .catch((err) => {
          if (!cancelled) setError(String(err));
        });
    }, 120);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [group, revision]);
  const safe = (text: string) =>
    [...group.folders]
      .sort((a, b) => b.length - a.length)
      .reduce((s, path) => s.replaceAll(path, group.name), text);
  return (
    <section className="min-w-0 overflow-hidden rounded-xl border border-[var(--border)] bg-[var(--surface)] text-xs">
      <div className="flex items-center gap-2 p-3">
        <h2 className="mr-auto text-sm font-semibold">代码星图</h2>
        {graph && (
          <span className="text-[var(--fg-muted)]">{graph.relations.filter(crosses).length} 条跨仓关系</span>
        )}
        <Button variant="ghost" size="sm" disabled={!graph && !error} onClick={() => refresh((v) => v + 1)}>
          <RefreshCw className="size-3.5" />
          重新分析
        </Button>
      </div>
      {error ? (
        <StateBanner kind="error" message={safe(error)} />
      ) : graph ? (
        <>
          {graph.incomplete && (
            <details className="px-4 pb-3 text-[var(--danger-fg)]">
              <summary>分析不完整 · {graph.issues.length} 项待核对</summary>
              {graph.issues.map((issue) => (
                <p key={issue}>{safe(issue)}</p>
              ))}
            </details>
          )}
          <StarField graph={graph} />
        </>
      ) : (
        <StateBanner kind="loading" message="正在分析工作区文件和调用关系…" />
      )}
    </section>
  );
}
