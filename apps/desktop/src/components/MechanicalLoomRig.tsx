import type { ActivePluginCall } from '@shadow/protocol';
import { useMemo } from 'react';
import { Radio } from 'lucide-react';
import type { TelemetryEventItem } from '@/bridge/monitor';
import type { MarketplacePlugin } from '@/bridge/plugins';
import { CallerLogo } from '@/components/CallerLogo';
import { PluginIcon } from '@/components/PluginIcon';
import { Badge } from '@/components/ui/badge';
import { Card } from '@/components/ui/card';
import { callerDisplayName, formatTokens, toolDisplayName } from '@/lib/telemetryDisplay';

export function inferMonitorPluginId(ev: TelemetryEventItem): string {
  const tool = (ev.tool || '').toLowerCase();
  const detail = `${ev.note ?? ''} ${(ev.files ?? []).join(' ')}`.toLowerCase();
  if (tool.includes('sentry') || detail.includes('sentry')) return 'sentry-observability';
  if (tool.includes('dbhub') || tool.includes('schema') || detail.includes('dbhub')) return 'dbhub';
  if (tool.includes('feishu') || detail.includes('feishu')) return 'quiteer-plugin-feishu-tables';
  if (tool.includes('lanhu') || detail.includes('lanhu')) return 'lanhu-design';
  if (tool === 'pull_source' || tool === 'list_sources' || tool === 'report_back_source') {
    return detail.includes('feishu') ? 'quiteer-plugin-feishu-tables' : 'lanhu-design';
  }
  if (tool === 'trigger_lint') return 'frontend-lint';
  if (tool === 'get_diagnostics' || tool === 'check_ipc_bridge') return 'frontend-typecheck';
  if (tool === 'create_snapshot' || tool === 'list_file_locks' || tool === 'release_file_locks' || tool === 'scan_branch_overlaps') {
    return 'git-safety';
  }
  if (tool.includes('port')) return 'port-radar';
  if (tool.includes('context7')) return 'context7';
  if (tool.includes('graphify') || tool === 'get_repo_map' || tool === 'read_code_skeleton' || tool === 'get_file_impact') {
    return 'graphify';
  }
  if (tool.includes('qpilot') || tool.includes('pilot')) return 'quiteer-pilot';
  if (tool.includes('playwright') || tool.includes('verify')) return 'web-electron-verify';
  return 'ai-harness';
}

const PLUGIN_FALLBACK_NAMES: Record<string, string> = {
  'frontend-lint': 'Oxlint 代码检查',
  'frontend-typecheck': 'TypeScript / Vue 类型',
  'lanhu-design': '蓝湖原型',
  'quiteer-plugin-feishu-tables': '飞书 CLI',
  'ai-harness': 'AI 接入',
  'git-safety': 'Git 安全',
  'port-radar': '端口雷达',
  'sentry-observability': 'Sentry',
  dbhub: 'DBHub',
  graphify: 'Graphify',
  context7: 'Context7',
  'web-electron-verify': 'Playwright 验收',
  'quiteer-pilot': 'Quiteer Pilot',
};

/** Generate a mathematically crisp involute-style SVG gear path. */
function gearPath(cx: number, cy: number, outerR: number, innerR: number, teeth: number): string {
  const pts: string[] = [];
  const step = (Math.PI * 2) / teeth;
  for (let i = 0; i < teeth; i++) {
    const a0 = i * step;
    const a1 = a0 + step * 0.2;
    const a2 = a0 + step * 0.32;
    const a3 = a0 + step * 0.62;
    const a4 = a0 + step * 0.74;
    const coords: Array<[number, number]> = [
      [cx + innerR * Math.cos(a0), cy + innerR * Math.sin(a0)],
      [cx + innerR * Math.cos(a1), cy + innerR * Math.sin(a1)],
      [cx + outerR * Math.cos(a2), cy + outerR * Math.sin(a2)],
      [cx + outerR * Math.cos(a3), cy + outerR * Math.sin(a3)],
      [cx + innerR * Math.cos(a4), cy + innerR * Math.sin(a4)],
    ];
    for (const [x, y] of coords) {
      pts.push(`${pts.length === 0 ? 'M' : 'L'}${x.toFixed(1)},${y.toFixed(1)}`);
    }
  }
  return `${pts.join(' ')} Z`;
}

const MAIN_GEAR = gearPath(0, 0, 56, 47, 16);
const SUB_GEAR_A = gearPath(0, 0, 28, 22, 10);
const SUB_GEAR_B = gearPath(0, 0, 22, 17, 8);
const MICRO_ROTOR = gearPath(0, 0, 9, 6.5, 6);

export function MechanicalLoomRig({
  events,
  plugins,
  daemonOnline,
  totalCalls,
  avgLatencyMs,
  tokensSaved,
  selectedCaller,
  selectedPlugin,
  onSelectCaller,
  onSelectPlugin,
  activeCalls,
}: {
  events: TelemetryEventItem[];
  plugins: MarketplacePlugin[];
  daemonOnline: boolean;
  totalCalls: number;
  avgLatencyMs: number;
  tokensSaved: number;
  selectedCaller: string | null;
  selectedPlugin: string | null;
  onSelectCaller: (caller: string | null) => void;
  onSelectPlugin: (pluginId: string | null) => void;
  activeCalls: ActivePluginCall[] | null;
}) {
  const pluginNameMap = useMemo(() => {
    const m = new Map<string, string>(Object.entries(PLUGIN_FALLBACK_NAMES));
    for (const p of plugins) m.set(p.id, p.name);
    return m;
  }, [plugins]);

  // Live calls have no historical event until they complete. Keep both endpoints
  // visible, without increasing historical counts or fabricating activity.
  const live = useMemo(() => {
    const calls = (activeCalls ?? []).filter(call =>
      (!selectedCaller || selectedCaller === call.caller) && (!selectedPlugin || selectedPlugin === call.pluginId));
    return {
      callers: new Set(calls.map(call => call.caller)),
      plugins: new Set(calls.map(call => call.pluginId)),
      count: calls.length,
    };
  }, [activeCalls, selectedCaller, selectedPlugin]);
  const running = live.count > 0;
  const graph = useMemo(() => {
    const callerMap = new Map<string, { count: number; errors: number; lastTs: number }>();
    const pluginMap = new Map<string, { count: number; errors: number; lastTs: number }>();
    const pairMap = new Map<string, { caller: string; pluginId: string; count: number; errors: number }>();

    for (const ev of events) {
      const caller = ev.caller || 'unknown';
      const pluginId = inferMonitorPluginId(ev);
      const ts = Date.parse(ev.timestamp) || 0;
      const isErr = ev.status === 'errors' || (ev.errorCount ?? 0) > 0;

      const c = callerMap.get(caller) ?? { count: 0, errors: 0, lastTs: 0 };
      c.count += 1;
      if (isErr) c.errors += 1;
      if (ts > c.lastTs) c.lastTs = ts;
      callerMap.set(caller, c);

      const p = pluginMap.get(pluginId) ?? { count: 0, errors: 0, lastTs: 0 };
      p.count += 1;
      if (isErr) p.errors += 1;
      if (ts > p.lastTs) p.lastTs = ts;
      pluginMap.set(pluginId, p);

      const pk = `${caller}=>${pluginId}`;
      const pair = pairMap.get(pk) ?? { caller, pluginId, count: 0, errors: 0 };
      pair.count += 1;
      if (isErr) pair.errors += 1;
      pairMap.set(pk, pair);
    }

    for (const { caller, pluginId } of activeCalls ?? []) {
      if (!callerMap.has(caller)) callerMap.set(caller, { count: 0, errors: 0, lastTs: 0 });
      if (!pluginMap.has(pluginId)) pluginMap.set(pluginId, { count: 0, errors: 0, lastTs: 0 });
      const key = `${caller}=>${pluginId}`;
      if (!pairMap.has(key)) pairMap.set(key, { caller, pluginId, count: 0, errors: 0 });
    }
    const callers = Array.from(callerMap.entries())
      .sort((a, b) => Number(live.callers.has(b[0])) - Number(live.callers.has(a[0])) || b[1].count - a[1].count)
      .slice(0, Math.max(6, live.callers.size))
      .map(([id, meta]) => ({ id, label: callerDisplayName(id), ...meta }));

    const pluginNodes = Array.from(pluginMap.entries())
      .sort((a, b) => Number(live.plugins.has(b[0])) - Number(live.plugins.has(a[0])) || b[1].count - a[1].count)
      .slice(0, Math.max(6, live.plugins.size))
      .map(([id, meta]) => ({ id, label: pluginNameMap.get(id) ?? id, ...meta }));

    const latest = events[0]
      ? {
          caller: callerDisplayName(events[0].caller || 'unknown'),
          tool: toolDisplayName(events[0].tool),
        }
      : null;

    const maxCaller = Math.max(1, ...callers.map((c) => c.count));
    const maxPlugin = Math.max(1, ...pluginNodes.map((p) => p.count));

    return { callers, pluginNodes, pairs: Array.from(pairMap.values()), latest, maxCaller, maxPlugin };
  }, [events, pluginNameMap, activeCalls, live]);

  // SVG layout coordinates (viewBox 920 x 340)
  const W = 920;
  const H = 340;
  const CX = W / 2;
  const CY = H / 2;

  const yPos = (idx: number, total: number) => {
    if (total <= 1) return CY;
    const pad = 42;
    const span = H - pad * 2;
    return pad + (idx / (total - 1)) * span;
  };

  // Determine gear speed based on real daemon + activity state
  const gearPlayState = running ? 'running' : 'paused';
  const mainGearDur = '7s';
  const subGearADur = '4.4s';
  const subGearBDur = '3.5s';

  const activeCallerSet = useMemo(() => {
    if (selectedCaller) return new Set([selectedCaller]);
    if (selectedPlugin) {
      return new Set(graph.pairs.filter((p) => p.pluginId === selectedPlugin).map((p) => p.caller));
    }
    return null;
  }, [graph.pairs, selectedCaller, selectedPlugin]);

  const activePluginSet = useMemo(() => {
    if (selectedPlugin) return new Set([selectedPlugin]);
    if (selectedCaller) {
      return new Set(graph.pairs.filter((p) => p.caller === selectedCaller).map((p) => p.pluginId));
    }
    return null;
  }, [graph.pairs, selectedCaller, selectedPlugin]);

  return (
    <Card className="relative overflow-hidden p-4">
      {/* Subtle top mechanical accent rail */}
      <div className="pointer-events-none absolute inset-x-0 top-0 h-[2px] bg-gradient-to-r from-transparent via-[var(--neon)]/60 to-transparent" />

      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <Radio className={`h-4 w-4 ${running ? 'text-[var(--neon)] motion-safe:animate-pulse' : 'text-[var(--fg-muted)]'}`} />
          <h2 className="text-sm font-semibold tracking-tight">机械织机动态调度台</h2>
          <Badge tone={!daemonOnline ? 'danger' : running ? 'ok' : 'neutral'}>
            {!daemonOnline ? '离线' : !activeCalls ? '实时状态不可用' : running ? `${live.count} 个调用中` : activeCalls.length ? '所选通道空闲' : '空闲'}
          </Badge>
          {graph.latest && (
            <span className="font-mono text-[11px] text-[var(--fg-muted)]">
              最近完成：{graph.latest.caller} → {graph.latest.tool}
            </span>
          )}
        </div>
        {(selectedCaller || selectedPlugin) && (
          <button
            type="button"
            onClick={() => {
              onSelectCaller(null);
              onSelectPlugin(null);
            }}
            className="rounded border border-[var(--neon-border)] bg-[var(--neon-soft)] px-2 py-0.5 text-[11px] font-medium text-[var(--ok-fg)] hover:brightness-110 cursor-pointer"
          >
            解除通道锁定
          </button>
        )}
      </div>

      {/* Main 3-Column Mechanical Stage */}
      <div className="relative grid grid-cols-1 items-center gap-3 lg:grid-cols-12">
        {/* Left: Harness Power Sources */}
        <div className="z-10 flex flex-col justify-center gap-2 lg:col-span-3">
          <div className="px-1 font-mono text-[10px] uppercase tracking-widest text-[var(--fg-muted)]">
            INPUT · HARNESS 动力源
          </div>
          {graph.callers.length === 0 ? (
            <div className="rounded-lg border border-dashed border-[var(--border)] p-4 text-center text-xs text-[var(--fg-muted)]">
              暂无 Harness 调用
            </div>
          ) : (
            graph.callers.map((c) => {
              const selected = selectedCaller === c.id;
              const dimmed = activeCallerSet !== null && !activeCallerSet.has(c.id);
              const calling = live.callers.has(c.id);
              return (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => {
                    onSelectPlugin(null);
                    onSelectCaller(selected ? null : c.id);
                  }}
                  className={`group relative flex items-center justify-between gap-2 rounded-lg border px-3 py-2 text-left text-xs transition-all cursor-pointer ${
                    selected
                      ? 'border-[var(--neon)] bg-[var(--neon-soft)] shadow-[0_0_16px_rgba(0,229,153,0.18)]'
                      : 'border-[var(--border)] bg-[var(--surface)] hover:border-[var(--border-strong)]'
                  } ${dimmed ? 'opacity-35' : 'opacity-100'}`}
                >
                  <div className="flex min-w-0 items-center gap-2">
                    <CallerLogo
                      caller={c.id}
                      size="md"
                      className={calling ? 'ring-2 ring-[var(--neon)]/40' : ''}
                    />
                    <span className="truncate font-semibold">{c.label}</span>
                  </div>
                  <div className="flex shrink-0 items-center gap-1.5 font-mono text-[11px]">
                    <span className="tabular-nums text-[var(--fg-muted)]">{c.count}</span>
                    {c.errors > 0 && <span className="text-[10px] text-amber-500">!{c.errors}</span>}
                  </div>
                </button>
              );
            })
          )}
        </div>

        {/* Center: Pure SVG Interlocking Gears + Animated Chamfered Conduits */}
        <div className="relative flex items-center justify-center lg:col-span-6">
          <svg
            viewBox={`0 0 ${W} ${H}`}
            className="h-[310px] w-full select-none overflow-visible"
            role="img"
            aria-label="机械织机动态流程调度图"
          >
            <defs>
              <radialGradient id="loomCoreGlow" cx="50%" cy="50%" r="50%">
                <stop offset="0%" stopColor="var(--neon)" stopOpacity={running ? 0.22 : 0.04} />
                <stop offset="100%" stopColor="var(--neon)" stopOpacity="0" />
              </radialGradient>
              <filter id="neonBlur" x="-30%" y="-30%" width="160%" height="160%">
                <feGaussianBlur stdDeviation="3" result="blur" />
                <feMerge>
                  <feMergeNode in="blur" />
                  <feMergeNode in="SourceGraphic" />
                </feMerge>
              </filter>
            </defs>

            {/* Precision blueprint background calibration rings */}
            <circle cx={CX} cy={CY} r="136" fill="url(#loomCoreGlow)" />
            <circle cx={CX} cy={CY} r="118" fill="none" stroke="var(--border)" strokeDasharray="3 6" />
            <circle cx={CX} cy={CY} r="88" fill="none" stroke="var(--border)" strokeOpacity="0.7" />
            <line x1={CX - 145} y1={CY} x2={CX + 145} y2={CY} stroke="var(--border)" strokeDasharray="2 4" />
            <line x1={CX} y1={CY - 138} x2={CX} y2={CY + 138} stroke="var(--border)" strokeDasharray="2 4" />

            {/* Left Conduits: Harness -> Loom Core */}
            {graph.callers.map((c, idx) => {
              const y = yPos(idx, graph.callers.length);
              const midX = 165 + (idx % 2) * 26;
              const d = `M 16 ${y} L ${midX} ${y} L ${midX + 34} ${CY} L ${CX - 76} ${CY}`;
              const active = live.callers.has(c.id);
              const weight = 1.4 + (c.count / graph.maxCaller) * 2.2;
              const dur = `${Math.max(1.2, 3.4 - (c.count / graph.maxCaller) * 1.8).toFixed(1)}s`;
              const pid = `c-left-${idx}`;
              return (
                <g key={c.id} opacity={active ? 1 : 0.38}>
                  <path d={d} fill="none" stroke="var(--border-strong)" strokeWidth={weight + 1.5} strokeLinejoin="round" />
                  <path
                    id={pid}
                    d={d}
                    fill="none"
                    stroke={active ? 'var(--neon)' : 'var(--border-strong)'}
                    strokeWidth={weight}
                    strokeLinejoin="round"
                    className={active ? 'loom-conduit-flow' : ''}
                    style={{ '--flow-dur': dur } as React.CSSProperties}
                  />
                  {active && (
                    <circle className="motion-reduce:hidden" r={3.8} fill="var(--neon)" filter="url(#neonBlur)">
                      <animateMotion dur={dur} repeatCount="indefinite" rotate="auto">
                        <mpath href={`#${pid}`} />
                      </animateMotion>
                    </circle>
                  )}
                </g>
              );
            })}

            {/* Right Conduits: Loom Core -> Plugin Actuators */}
            {graph.pluginNodes.map((p, idx) => {
              const y = yPos(idx, graph.pluginNodes.length);
              const midX = W - 165 - (idx % 2) * 26;
              const d = `M ${CX + 76} ${CY} L ${midX - 34} ${CY} L ${midX} ${y} L ${W - 16} ${y}`;
              const active = live.plugins.has(p.id);
              const weight = 1.4 + (p.count / graph.maxPlugin) * 2.2;
              const dur = `${Math.max(1.2, 3.4 - (p.count / graph.maxPlugin) * 1.8).toFixed(1)}s`;
              const pid = `c-right-${idx}`;
              return (
                <g key={p.id} opacity={active ? 1 : 0.38}>
                  <path d={d} fill="none" stroke="var(--border-strong)" strokeWidth={weight + 1.5} strokeLinejoin="round" />
                  <path
                    id={pid}
                    d={d}
                    fill="none"
                    stroke={active ? 'var(--neon)' : 'var(--border-strong)'}
                    strokeWidth={weight}
                    strokeLinejoin="round"
                    className={active ? 'loom-conduit-flow' : ''}
                    style={{ '--flow-dur': dur } as React.CSSProperties}
                  />
                  {active && (
                    <circle className="motion-reduce:hidden" r={3.8} fill="var(--neon)" filter="url(#neonBlur)">
                      <animateMotion dur={dur} repeatCount="indefinite" rotate="auto">
                        <mpath href={`#${pid}`} />
                      </animateMotion>
                    </circle>
                  )}
                </g>
              );
            })}

            {/* Secondary Meshing Gear A (Upper-Right, CCW) */}
            <g transform={`translate(${CX + 62}, ${CY - 54})`}>
              <path
                d={SUB_GEAR_A}
                fill="var(--surface)"
                stroke="var(--neon)"
                strokeOpacity="0.65"
                strokeWidth="1.6"
                className="loom-gear-ccw"
                style={{ '--gear-dur': subGearADur, animationPlayState: gearPlayState } as React.CSSProperties}
              />
              <circle r="7" fill="var(--bg)" stroke="var(--border-strong)" strokeWidth="1.5" />
            </g>

            {/* Tertiary Meshing Pinion B (Lower-Left, CW, Industrial Amber Accent) */}
            <g transform={`translate(${CX - 58}, ${CY + 52})`}>
              <path
                d={SUB_GEAR_B}
                fill="var(--surface)"
                stroke="#f59e0b"
                strokeOpacity="0.7"
                strokeWidth="1.5"
                className="loom-gear-cw"
                style={{ '--gear-dur': subGearBDur, animationPlayState: gearPlayState } as React.CSSProperties}
              />
              <circle r="5.5" fill="var(--bg)" stroke="#f59e0b" strokeOpacity="0.6" strokeWidth="1.3" />
            </g>

            {/* Primary Central Loom Gear (CW) */}
            <g transform={`translate(${CX}, ${CY})`}>
              <path
                d={MAIN_GEAR}
                fill="var(--surface-elevated)"
                stroke={running ? 'var(--neon)' : 'var(--border-strong)'}
                strokeWidth="2"
                className="loom-gear-cw"
                style={{ '--gear-dur': mainGearDur, animationPlayState: gearPlayState } as React.CSSProperties}
              />
              <circle r="39" fill="var(--bg)" stroke="var(--border-strong)" strokeWidth="1.5" />
              <circle r="33" fill="none" stroke="var(--neon)" strokeOpacity="0.28" strokeDasharray="4 3" />
              <text
                y="-10"
                textAnchor="middle"
                fill="var(--fg)"
                fontSize="16"
                fontWeight="700"
                fontFamily="ui-monospace, SFMono-Regular, monospace"
              >
                {totalCalls}
              </text>
              <text
                y="5"
                textAnchor="middle"
                fill="var(--fg-muted)"
                fontSize="9"
                fontFamily="ui-monospace, SFMono-Regular, monospace"
              >
                {avgLatencyMs}ms AVG
              </text>
              <text
                y="19"
                textAnchor="middle"
                fill="var(--ok-fg)"
                fontSize="9.5"
                fontWeight="600"
                fontFamily="ui-monospace, SFMono-Regular, monospace"
              >
                -{formatTokens(tokensSaved)} TOK
              </text>
            </g>
          </svg>
        </div>

        {/* Right: Plugin Actuator Stations */}
        <div className="z-10 flex flex-col justify-center gap-2 lg:col-span-3">
          <div className="px-1 text-right font-mono text-[10px] uppercase tracking-widest text-[var(--fg-muted)]">
            OUTPUT · PLUGIN 执行工位
          </div>
          {graph.pluginNodes.length === 0 ? (
            <div className="rounded-lg border border-dashed border-[var(--border)] p-4 text-center text-xs text-[var(--fg-muted)]">
              暂无插件调度
            </div>
          ) : (
            graph.pluginNodes.map((p) => {
              const selected = selectedPlugin === p.id;
              const dimmed = activePluginSet !== null && !activePluginSet.has(p.id);
              const spinning = live.plugins.has(p.id);
              return (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => {
                    onSelectCaller(null);
                    onSelectPlugin(selected ? null : p.id);
                  }}
                  className={`group flex items-center justify-between gap-2 rounded-lg border px-3 py-2 text-left text-xs transition-all cursor-pointer ${
                    selected
                      ? 'border-[var(--neon)] bg-[var(--neon-soft)] shadow-[0_0_16px_rgba(0,229,153,0.18)]'
                      : 'border-[var(--border)] bg-[var(--surface)] hover:border-[var(--border-strong)]'
                  } ${dimmed ? 'opacity-35' : 'opacity-100'}`}
                >
                  <div className="flex min-w-0 items-center gap-2">
                    <PluginIcon pluginId={p.id} framed={false} className="h-3.5 w-3.5" />
                    <span className="truncate font-semibold">{p.label}</span>
                  </div>
                  <div className="flex shrink-0 items-center gap-1.5">
                    <span className="font-mono text-[11px] tabular-nums text-[var(--fg-muted)]">{p.count}</span>
                    <svg viewBox="-11 -11 22 22" className="h-4 w-4 shrink-0">
                      <path
                        d={MICRO_ROTOR}
                        fill="none"
                        stroke={selected ? 'var(--neon)' : 'var(--fg-muted)'}
                        strokeWidth="1.4"
                        className="loom-gear-cw"
                        style={{
                          '--gear-dur': '4s',
                          animationPlayState: spinning ? 'running' : 'paused',
                        } as React.CSSProperties}
                      />
                    </svg>
                  </div>
                </button>
              );
            })
          )}
        </div>
      </div>
    </Card>
  );
}
