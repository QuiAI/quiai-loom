import type { TelemetryEventItem } from '@/bridge/monitor';
import { CallerLogo } from '@/components/CallerLogo';
import { Badge } from '@/components/ui/primitives';
import {
  callerDisplayName, eventAction, eventOwner, eventResult, formatEventTime, PLUGIN_FALLBACK_NAMES,
} from '@/lib/telemetryDisplay';
import { useAppStore } from '@/stores/useAppStore';

function EventStatus({ event }: { event: TelemetryEventItem }) {
  if (event.status === 'blocked') return <Badge tone="warning">已阻止</Badge>;
  if (event.status === 'loop-warning') return <Badge tone="warning">重复错误</Badge>;
  if (event.status === 'errors' || event.errorCount) {
    return <Badge tone="danger">{event.errorCount ? `错误 ${event.errorCount}` : '失败'}</Badge>;
  }
  return event.status === 'ok' ? <Badge tone="ok">正常</Badge> : <Badge>未记录</Badge>;
}

export function TelemetryTable({ events }: { events: TelemetryEventItem[] }) {
  const plugins = useAppStore(state => state.plugins);
  const names = new Map(Object.entries(PLUGIN_FALLBACK_NAMES));
  if (plugins.status === 'ready') for (const p of plugins.data) names.set(p.id, p.name);
  const pluginName = (id: string) => names.get(id) ?? id;

  return (
    <div className="overflow-x-auto rounded-lg border border-[var(--border)]">
      <table className="w-full border-collapse text-left text-xs">
        <thead>
          <tr className="border-b border-[var(--border)] bg-[var(--surface)] text-[11px] text-[var(--fg-muted)]">
            {['时间', '调用来源', '插件 / 模块', '执行动作', '目标 / 结果', '耗时', '状态'].map(label => (
              <th key={label} className="whitespace-nowrap px-2.5 py-2 font-medium">{label}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {events.map(ev => {
            const owner = eventOwner(ev);
            const name = pluginName(owner);
            const action = eventAction(ev);
            const result = eventResult(ev, pluginName);
            return (
              <tr key={ev.id} className="border-b border-[var(--border)]/60 last:border-0 hover:bg-[var(--surface)]">
                <td className="whitespace-nowrap px-2.5 py-2 font-mono text-[11px] text-[var(--fg-muted)]">
                  {formatEventTime(ev.timestamp)}
                </td>
                <td className="whitespace-nowrap px-2.5 py-2">
                  <span className="inline-flex items-center gap-1.5">
                    <CallerLogo caller={ev.caller} size="sm" />{callerDisplayName(ev.caller)}
                  </span>
                </td>
                <td className="min-w-28 px-2.5 py-2 font-medium [overflow-wrap:anywhere]">
                  {name}
                  {name !== owner && <div className="font-mono text-[10px] text-[var(--fg-muted)]">{owner}</div>}
                </td>
                <td className="min-w-32 px-2.5 py-2 font-medium [overflow-wrap:anywhere]">
                  {action}
                  {action !== ev.tool && <div className="font-mono text-[10px] text-[var(--fg-muted)]">{ev.tool}</div>}
                </td>
                <td className="min-w-40 max-w-xs px-2.5 py-2 text-[var(--fg-muted)] [overflow-wrap:anywhere]">
                  {ev.files && ev.files.length > 3 ? (
                    <details><summary className="cursor-pointer">{ev.files.length} 个文件</summary>{result}</details>
                  ) : result}
                </td>
                <td className="whitespace-nowrap px-2.5 py-2 font-mono text-[11px] text-[var(--fg-muted)]">
                  {ev.durationMs != null ? `${ev.durationMs}ms` : '—'}
                </td>
                <td className="whitespace-nowrap px-2.5 py-2"><EventStatus event={ev} /></td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
