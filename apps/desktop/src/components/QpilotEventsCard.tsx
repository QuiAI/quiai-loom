import { useCallback, useEffect, useState } from 'react';
import { Activity, AlertTriangle, CheckCircle2, RefreshCw, Terminal } from 'lucide-react';
import { pluginsBridge } from '@/bridge/plugins';
import { Badge, Button, Card } from '@/components/ui/primitives';
import { formatEventTime } from '@/lib/telemetryDisplay';

interface QpilotSession {
  sessionId: string;
  cdpPort?: number;
  targets: number;
  openedAt?: string;
}

interface QpilotRun {
  type: string;
  ok: boolean;
  durationMs: number;
  passedSteps: number;
  totalSteps: number;
  url?: string;
  timestamp?: string;
}

interface QpilotFailure {
  type: string;
  url: string;
  errors: string[];
  timestamp?: string;
}

interface QpilotEventsSnapshot {
  available: boolean;
  rawCount: number;
  sessions: QpilotSession[];
  runs: QpilotRun[];
  failures: QpilotFailure[];
}

export function QpilotEventsCard({
  projectRoot,
  enabled,
}: {
  projectRoot: string;
  enabled: boolean;
}) {
  const [data, setData] = useState<QpilotEventsSnapshot | null>(null);
  const [loading, setLoading] = useState(false);

  const load = useCallback(async () => {
    if (!projectRoot || !enabled) {
      setData(null);
      return;
    }
    setLoading(true);
    try {
      const res = await pluginsBridge.pluginData<QpilotEventsSnapshot>(projectRoot, 'quiteer-pilot', {
        action: 'events',
      });
      setData(res);
    } catch {
      setData(null);
    } finally {
      setLoading(false);
    }
  }, [projectRoot, enabled]);

  useEffect(() => {
    void load();
  }, [load]);

  if (!enabled || !data || !data.available || (data.sessions.length === 0 && data.runs.length === 0 && data.failures.length === 0)) {
    return null;
  }

  const passCount = data.runs.filter((r) => r.ok).length;
  const passRate = data.runs.length > 0 ? Math.round((passCount / data.runs.length) * 100) : 100;

  return (
    <Card className="space-y-3 border-[var(--border)] bg-[var(--surface)]/90 p-3.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <Terminal className="h-4 w-4 text-[var(--neon)]" />
          <span className="text-xs font-semibold tracking-tight">Quiteer Pilot 实时验收微现场</span>
          <Badge tone="neutral">活跃会话 {data.sessions.length}</Badge>
          {data.runs.length > 0 && (
            <Badge tone={passRate === 100 ? 'ok' : 'warning'}>
              通过率 {passRate}% ({passCount}/{data.runs.length})
            </Badge>
          )}
          {data.failures.length > 0 && (
            <Badge tone="danger">失败微现场 {data.failures.length}</Badge>
          )}
        </div>
        <Button variant="outline" size="sm" disabled={loading} onClick={() => void load()} className="h-7 px-2 text-[11px]">
          <RefreshCw className={`h-3 w-3 ${loading ? 'animate-spin' : ''}`} />
          刷新
        </Button>
      </div>

      {data.sessions.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {data.sessions.map((s) => (
            <span
              key={s.sessionId}
              className="inline-flex items-center gap-1.5 rounded-md border border-[var(--neon-border)] bg-[var(--neon-soft)] px-2 py-0.5 font-mono text-[10px] text-[var(--ok-fg)]"
            >
              <Activity className="h-3 w-3" />
              {s.sessionId}
              {s.cdpPort ? ` :${s.cdpPort}` : ''}
              {s.targets > 0 ? ` · ${s.targets} targets` : ''}
            </span>
          ))}
        </div>
      )}

      {data.runs.length > 0 && (
        <div className="grid grid-cols-1 gap-1.5 md:grid-cols-2">
          {data.runs.slice(0, 4).map((run, idx) => (
            <div
              key={`${run.type}-${run.timestamp ?? idx}`}
              className="flex items-center justify-between gap-2 rounded-lg border border-[var(--border)] bg-[var(--bg)] px-2.5 py-1.5 text-[11px]"
            >
              <div className="flex min-w-0 items-center gap-1.5">
                {run.ok ? (
                  <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-500" />
                ) : (
                  <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-amber-500" />
                )}
                <span className="truncate font-mono">{run.type}</span>
                {run.url && <span className="truncate text-[10px] text-[var(--fg-muted)]">{run.url}</span>}
              </div>
              <span className="shrink-0 font-mono text-[10px] text-[var(--fg-muted)]">
                {run.passedSteps}/{run.totalSteps} · {run.durationMs}ms
              </span>
            </div>
          ))}
        </div>
      )}

      {data.failures.length > 0 && (
        <div className="space-y-1.5">
          {data.failures.slice(0, 2).map((f, idx) => (
            <div
              key={`${f.url}-${f.timestamp ?? idx}`}
              className="rounded-lg border border-rose-500/30 bg-rose-500/5 px-3 py-2 text-[11px]"
            >
              <div className="flex items-center justify-between gap-2 font-mono text-[10px] text-rose-400">
                <span className="truncate">{f.url}</span>
                {f.timestamp && <span className="shrink-0">{formatEventTime(f.timestamp)}</span>}
              </div>
              <ul className="mt-1 space-y-0.5 text-[11px] text-[var(--fg)]">
                {f.errors.slice(0, 3).map((err, i) => (
                  <li key={i} className="truncate">• {err}</li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      )}
    </Card>
  );
}
