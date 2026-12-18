import { useMemo, useState } from 'react';
import type { TelemetryEventItem } from '@/bridge/monitor';
import type { MarketplacePlugin } from '@/bridge/plugins';
import { inferMonitorPluginId } from '@/components/MechanicalLoomRig';
import { Card } from '@/components/ui/card';
import { callerDisplayName } from '@/lib/telemetryDisplay';

const PALETTE = ['#00e599', '#38bdf8', '#f59e0b', '#a855f7', '#f43f5e', '#64748b'];

export function MechanicalCharts({
  events,
  plugins,
}: {
  events: TelemetryEventItem[];
  plugins: MarketplacePlugin[];
}) {
  const [gaugeMode, setGaugeMode] = useState<'caller' | 'plugin'>('caller');
  const [hoverBucket, setHoverBucket] = useState<number | null>(null);

  const pluginNameMap = useMemo(() => {
    const m = new Map<string, string>();
    for (const p of plugins) m.set(p.id, p.name);
    return m;
  }, [plugins]);

  // Bucket recent events into 18 chronological slices for the mechanical pulse histogram
  const buckets = useMemo(() => {
    const valid = events
      .map((e) => ({ ev: e, ts: Date.parse(e.timestamp) || 0 }))
      .filter((x) => x.ts > 0)
      .sort((a, b) => a.ts - b.ts);
    const count = 18;
    if (valid.length === 0) {
      return Array.from({ length: count }, (_, i) => ({
        idx: i,
        total: 0,
        errors: 0,
        avgMs: 0,
        label: '--:--',
      }));
    }
    const minTs = valid[0].ts;
    const maxTs = Math.max(valid[valid.length - 1].ts, minTs + 60_000);
    const step = (maxTs - minTs) / count;
    const arr = Array.from({ length: count }, (_, i) => {
      const start = minTs + i * step;
      const d = new Date(start);
      return {
        idx: i,
        total: 0,
        errors: 0,
        sumMs: 0,
        label: d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false }),
      };
    });
    for (const { ev, ts } of valid) {
      const bi = Math.min(count - 1, Math.floor((ts - minTs) / step));
      arr[bi].total += 1;
      arr[bi].sumMs += ev.durationMs ?? 0;
      if (ev.status === 'errors' || (ev.errorCount ?? 0) > 0) arr[bi].errors += 1;
    }
    return arr.map((b) => ({
      idx: b.idx,
      total: b.total,
      errors: b.errors,
      avgMs: b.total > 0 ? Math.round(b.sumMs / b.total) : 0,
      label: b.label,
    }));
  }, [events]);

  const maxBucket = Math.max(1, ...buckets.map((b) => b.total));

  // Donut gauge segments
  const slices = useMemo(() => {
    const counts = new Map<string, number>();
    for (const ev of events) {
      const key = gaugeMode === 'caller' ? callerDisplayName(ev.caller || 'unknown') : pluginNameMap.get(inferMonitorPluginId(ev)) ?? inferMonitorPluginId(ev);
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    const entries = Array.from(counts.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 6);
    const total = entries.reduce((s, [, v]) => s + v, 0);
    let acc = 0;
    return {
      total,
      items: entries.map(([label, value], i) => {
        const pct = total > 0 ? value / total : 0;
        const start = acc;
        acc += pct;
        return { label, value, pct, start, color: PALETTE[i % PALETTE.length] };
      }),
    };
  }, [events, gaugeMode, pluginNameMap]);

  const R = 48;
  const CIRC = 2 * Math.PI * R;
  const activeBar = hoverBucket !== null ? buckets[hoverBucket] : null;

  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
      {/* Left: Call Pulse Histogram */}
      <Card className="space-y-2.5 p-4 lg:col-span-7">
        <div className="flex items-center justify-between gap-2">
          <div>
            <h3 className="text-xs font-semibold tracking-tight">调用脉冲波形图</h3>
            <p className="text-[11px] text-[var(--fg-muted)]">
              {activeBar
                ? `时段 ${activeBar.label} · ${activeBar.total} 次调用 · 均耗 ${activeBar.avgMs}ms${activeBar.errors ? ` · ${activeBar.errors} 错误` : ''}`
                : '悬停柱体查看各时段吞吐与平均耗时'}
            </p>
          </div>
          <span className="font-mono text-[10px] text-[var(--fg-muted)]">PEAK {maxBucket}</span>
        </div>

        <svg viewBox="0 0 540 135" className="h-36 w-full select-none">
          {[0.25, 0.5, 0.75, 1].map((g) => (
            <line
              key={g}
              x1="0"
              y1={112 - g * 96}
              x2="540"
              y2={112 - g * 96}
              stroke="var(--border)"
              strokeDasharray="3 4"
            />
          ))}
          {buckets.map((b, i) => {
            const x = i * 30 + 6;
            const barH = b.total > 0 ? Math.max(4, (b.total / maxBucket) * 94) : 2;
            const errH = b.errors > 0 ? Math.min(barH, Math.max(3, (b.errors / maxBucket) * 94)) : 0;
            const hovered = hoverBucket === i;
            return (
              <g
                key={b.idx}
                className="cursor-pointer"
                onMouseEnter={() => setHoverBucket(i)}
                onMouseLeave={() => setHoverBucket(null)}
              >
                <rect x={x - 3} y="12" width="24" height="104" fill="transparent" />
                <rect
                  x={x}
                  y={112 - barH}
                  width="18"
                  height={barH}
                  rx="3"
                  fill={b.total > 0 ? 'var(--neon)' : 'var(--border)'}
                  opacity={hovered ? 1 : b.total > 0 ? 0.78 : 0.45}
                />
                {errH > 0 && (
                  <rect x={x} y={112 - barH} width="18" height={errH} rx="2" fill="#f43f5e" />
                )}
                {i % 3 === 0 && (
                  <text
                    x={x + 9}
                    y="128"
                    textAnchor="middle"
                    fill="var(--fg-muted)"
                    fontSize="9"
                    fontFamily="ui-monospace, SFMono-Regular, monospace"
                  >
                    {b.label}
                  </text>
                )}
              </g>
            );
          })}
        </svg>
      </Card>

      {/* Right: Mechanical Donut Load Gauge */}
      <Card className="space-y-2.5 p-4 lg:col-span-5">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-xs font-semibold tracking-tight">负载占比仪表环</h3>
          <div className="inline-flex rounded-md border border-[var(--border)] bg-[var(--surface)] p-0.5 text-[11px]">
            <button
              type="button"
              onClick={() => setGaugeMode('caller')}
              className={`rounded px-2 py-0.5 cursor-pointer ${
                gaugeMode === 'caller' ? 'bg-[var(--surface-elevated)] font-medium text-[var(--fg)] shadow-xs' : 'text-[var(--fg-muted)]'
              }`}
            >
              按来源
            </button>
            <button
              type="button"
              onClick={() => setGaugeMode('plugin')}
              className={`rounded px-2 py-0.5 cursor-pointer ${
                gaugeMode === 'plugin' ? 'bg-[var(--surface-elevated)] font-medium text-[var(--fg)] shadow-xs' : 'text-[var(--fg-muted)]'
              }`}
            >
              按插件
            </button>
          </div>
        </div>

        <div className="flex items-center gap-4">
          <svg viewBox="0 0 128 128" className="h-32 w-32 shrink-0 select-none">
            <circle cx="64" cy="64" r={R} fill="none" stroke="var(--border)" strokeWidth="11" />
            {slices.items.map((s) => (
              <circle
                key={s.label}
                cx="64"
                cy="64"
                r={R}
                fill="none"
                stroke={s.color}
                strokeWidth="11"
                strokeDasharray={`${Math.max(2, s.pct * CIRC - 2)} ${CIRC}`}
                strokeDashoffset={-s.start * CIRC}
                transform="rotate(-90 64 64)"
              />
            ))}
            <text
              x="64"
              y="62"
              textAnchor="middle"
              fill="var(--fg)"
              fontSize="16"
              fontWeight="700"
              fontFamily="ui-monospace, SFMono-Regular, monospace"
            >
              {slices.total}
            </text>
            <text
              x="64"
              y="76"
              textAnchor="middle"
              fill="var(--fg-muted)"
              fontSize="9"
              fontFamily="ui-monospace, SFMono-Regular, monospace"
            >
              CALLS
            </text>
          </svg>

          <div className="min-w-0 flex-1 space-y-1.5 text-xs">
            {slices.items.length === 0 ? (
              <p className="text-[var(--fg-muted)]">暂无数据</p>
            ) : (
              slices.items.map((s) => (
                <div key={s.label} className="flex items-center justify-between gap-2">
                  <span className="flex min-w-0 items-center gap-1.5">
                    <span className="h-2 w-2 shrink-0 rounded-full" style={{ backgroundColor: s.color }} />
                    <span className="truncate">{s.label}</span>
                  </span>
                  <span className="shrink-0 font-mono text-[11px] tabular-nums text-[var(--fg-muted)]">
                    {Math.round(s.pct * 100)}%
                  </span>
                </div>
              ))
            )}
          </div>
        </div>
      </Card>
    </div>
  );
}
