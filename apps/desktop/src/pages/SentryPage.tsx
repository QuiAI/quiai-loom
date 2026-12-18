import { useEffect, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { toast } from 'sonner';
import { pluginsBridge } from '@/bridge/plugins';
import { bridge } from '@/bridge/tauri';
import type { AsyncState } from '@/bridge/types';
import { Badge, Button, Card, StateBanner } from '@/components/ui/primitives';
import { useAppStore } from '@/stores/useAppStore';

interface SentryIssue {
  id: string;
  project?: string;
  title: string;
  level?: string;
  count?: number;
  lastSeen?: string;
  url?: string;
}

interface SentrySummary {
  stack?: string;
  environment?: string;
}

interface SentrySettings {
  configured?: boolean;
  projectSlug?: string;
  environment?: string;
}

const LEVELS: Record<string, string> = {
  fatal: '致命',
  error: '错误',
  warning: '警告',
  info: '信息',
  debug: '调试',
};

const STATUSES = [
  { value: 'unresolved', label: '未解决' },
  { value: 'resolved', label: '已解决' },
  { value: 'ignored', label: '已忽略' },
];

const PERIODS = [
  { value: '24h', label: '近 24 小时' },
  { value: '7d', label: '近 7 天' },
  { value: '14d', label: '近 14 天' },
  { value: '30d', label: '近 30 天' },
];

function errText(err: unknown): string {
  if (err instanceof Error) return err.message;
  if (err && typeof err === 'object') {
    const o = err as Record<string, unknown>;
    if (typeof o.message === 'string') return o.message;
  }
  return typeof err === 'string' ? err : '读取失败';
}

export function SentryPage() {
  const { projectRoot, refreshTodos } = useAppStore();
  const [settings, setSettings] = useState<AsyncState<SentrySettings>>({ status: 'idle' });
  const [status, setStatus] = useState('unresolved');
  const [period, setPeriod] = useState('7d');
  const [environment, setEnvironment] = useState('');
  const [issues, setIssues] = useState<AsyncState<SentryIssue[]>>({ status: 'idle' });
  const [selectedId, setSelectedId] = useState('');
  const [summaries, setSummaries] = useState<Record<string, AsyncState<SentrySummary>>>({});
  const [packet, setPacket] = useState<AsyncState<Record<string, unknown>>>({ status: 'idle' });
  const [busy, setBusy] = useState(false);

  const loadIssues = async (env = environment) => {
    setBusy(true);
    setIssues({ status: 'loading' });
    setSelectedId('');
    setSummaries({});
    try {
      const current = await pluginsBridge.pluginData<SentrySettings>('', 'sentry-observability', {
        action: 'settings',
      });
      setSettings({ status: 'ready', data: current });
      if (!current.configured) {
        setIssues({ status: 'empty', message: '请先在 Sentry 插件配置中填写服务地址、组织、项目和只读 Token' });
        return;
      }
      const res = await pluginsBridge.pluginData<{ issues?: unknown }>('', 'sentry-observability', {
        action: 'list',
        status,
        period,
        environment: env.trim(),
      });
      const list = Array.isArray(res.issues) ? res.issues : [];
      if (list.length === 0) {
        setIssues({ status: 'empty', message: '当前筛选条件下无 Sentry 异常' });
        return;
      }
      setIssues({
        status: 'ready',
        data: list.map((entry, idx) => {
          const r = (entry && typeof entry === 'object' ? entry : {}) as Record<string, unknown>;
          return {
            id: String(r.id ?? idx),
            project: typeof r.project === 'string' ? r.project : undefined,
            title: String(r.title ?? '(untitled)'),
            level: typeof r.level === 'string' ? r.level : undefined,
            count: typeof r.count === 'number' ? r.count : undefined,
            lastSeen: typeof r.lastSeen === 'string' ? r.lastSeen : undefined,
            url: typeof r.url === 'string' ? r.url : undefined,
          };
        }),
      });
    } catch (err) {
      setIssues({ status: 'error', error: errText(err) });
    } finally {
      setBusy(false);
    }
  };

  useEffect(() => {
    void loadIssues('');
  }, []);

  const loadSummary = async (issueId: string): Promise<SentrySummary | null> => {
    setSummaries((prev) => ({ ...prev, [issueId]: { status: 'loading' } }));
    try {
      const data = await pluginsBridge.pluginData<SentrySummary>('', 'sentry-observability', {
        action: 'issue',
        issueId,
        environment: environment.trim(),
      });
      setSummaries((prev) => ({ ...prev, [issueId]: { status: 'ready', data } }));
      return data;
    } catch (err) {
      setSummaries((prev) => ({ ...prev, [issueId]: { status: 'error', error: errText(err) } }));
      return null;
    }
  };

  const toggleIssue = async (issueId: string) => {
    if (selectedId === issueId) {
      setSelectedId('');
      return;
    }
    setSelectedId(issueId);
    const existing = summaries[issueId];
    if (!existing || existing.status !== 'ready') await loadSummary(issueId);
  };

  const inspectPacket = async (issueId: string) => {
    setPacket({ status: 'loading' });
    try {
      const data = await pluginsBridge.sentryAction<Record<string, unknown>>('', 'sentry_get_crash_packet', {
        issueId,
      });
      setPacket({ status: 'ready', data });
    } catch (err) {
      setPacket({ status: 'error', error: errText(err) });
    }
  };

  const addIssueToTodo = async (issue: SentryIssue) => {
    if (!projectRoot) {
      toast.error('请先选择工作区后再转待办');
      return;
    }
    try {
      const cached = summaries[issue.id];
      const summary = cached?.status === 'ready' ? cached.data : await loadSummary(issue.id);
      if (!summary) return;
      const creationKey = Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) =>
        b.toString(16).padStart(2, '0'),
      ).join('');
      const note = [
        `Sentry #${issue.id}${issue.project ? ` · ${issue.project}` : ''}`,
        `环境 · ${summary.environment || '未标注'}`,
        issue.url ?? '',
        summary.stack || '暂无堆栈信息',
      ]
        .filter(Boolean)
        .join('\n');
      await bridge.createTodo(projectRoot, {
        creationKey,
        title: issue.title.trim().slice(0, 200) || `Sentry #${issue.id}`,
        note,
        contentHtml: '',
        priority: issue.level === 'fatal' || issue.level === 'error' ? 'high' : 'normal',
      });
      toast.success('已加入待办队列');
      await refreshTodos();
    } catch (err) {
      toast.error(`加入待办失败：${errText(err)}`);
    }
  };

  return (
    <div className="mx-auto flex max-w-5xl flex-col gap-4">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-lg font-semibold">Sentry 异常观测</h1>
          <p className="text-xs text-[var(--fg-muted)]">
            全局 Sentry 连接 · 异常检索 · Crash Packet 详情 · 一键转待办
            {settings.status === 'ready' && settings.data.projectSlug ? ` · ${settings.data.projectSlug}` : ''}
          </p>
        </div>
        <Button variant="outline" disabled={busy} onClick={() => void loadIssues()}>
          <RefreshCw className="h-3.5 w-3.5" />
          <span>刷新</span>
        </Button>
      </div>

      <form
        onSubmit={(e) => {
          e.preventDefault();
          void loadIssues();
        }}
        className="flex flex-wrap gap-2"
      >
        <select
          value={status}
          onChange={(e) => setStatus(e.target.value)}
          aria-label="异常状态"
          className="h-8 rounded-md border border-[var(--border)] bg-[var(--bg)] px-2 text-xs"
        >
          {STATUSES.map((s) => (
            <option key={s.value} value={s.value}>
              {s.label}
            </option>
          ))}
        </select>
        <select
          value={period}
          onChange={(e) => setPeriod(e.target.value)}
          aria-label="时间范围"
          className="h-8 rounded-md border border-[var(--border)] bg-[var(--bg)] px-2 text-xs"
        >
          {PERIODS.map((p) => (
            <option key={p.value} value={p.value}>
              {p.label}
            </option>
          ))}
        </select>
        <input
          value={environment}
          onChange={(e) => setEnvironment(e.target.value)}
          placeholder="全部环境"
          aria-label="环境"
          className="h-8 flex-1 rounded-md border border-[var(--border)] bg-[var(--bg)] px-2.5 text-xs outline-none"
        />
        <Button type="submit" disabled={busy}>
          查询
        </Button>
      </form>

      {issues.status === 'loading' && <StateBanner kind="loading" message="拉取 Sentry 异常列表..." />}
      {issues.status === 'empty' && <StateBanner kind="empty" message={issues.message ?? '无异常'} />}
      {issues.status === 'error' && <StateBanner kind="error" message={`Sentry 读取失败：${issues.error}`} />}
      {issues.status === 'ready' && (
        <Card>
          <ul className="divide-y divide-[var(--border)] text-xs">
            {issues.data.map((issue) => {
              const open = selectedId === issue.id;
              const summary = summaries[issue.id];
              return (
                <li key={issue.id} className="py-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <button
                      onClick={() => void toggleIssue(issue.id)}
                      aria-expanded={open}
                      className="min-w-0 flex-1 text-left hover:underline cursor-pointer"
                    >
                      <div className="flex items-center gap-1.5">
                        {issue.level && <Badge>{LEVELS[issue.level] ?? issue.level}</Badge>}
                        <span className="truncate font-medium">{issue.title}</span>
                      </div>
                      <div className="truncate text-[11px] text-[var(--fg-muted)]">
                        #{issue.id}
                        {issue.project ? ` · ${issue.project}` : ''}
                        {issue.lastSeen ? ` · ${issue.lastSeen}` : ''}
                      </div>
                    </button>
                    <div className="flex shrink-0 items-center gap-1.5">
                      {issue.count !== undefined && <Badge>{issue.count} 次</Badge>}
                      <Button variant="outline" disabled={busy} onClick={() => void addIssueToTodo(issue)}>
                        转待办
                      </Button>
                    </div>
                  </div>
                  {open && (
                    <div className="mt-2 flex flex-col gap-2">
                      <div className="flex items-center gap-2">
                        <Button
                          variant="outline"
                          disabled={packet.status === 'loading'}
                          onClick={() => void inspectPacket(issue.id)}
                        >
                          查看 Crash Packet
                        </Button>
                        {issue.url && (
                          <Button variant="ghost" onClick={() => void bridge.openExternalUrl(issue.url!)}>
                            查看来源 ↗
                          </Button>
                        )}
                      </div>
                      {summary?.status === 'loading' && <StateBanner kind="loading" message="读取堆栈摘要..." />}
                      {summary?.status === 'error' && <StateBanner kind="error" message={`堆栈摘要失败：${summary.error}`} />}
                      {summary?.status === 'ready' && (
                        <pre className="max-h-56 overflow-auto rounded bg-[var(--bg)] p-2.5 text-[11px] text-[var(--fg-muted)]">
                          {summary.data.stack || '暂无堆栈信息'}
                        </pre>
                      )}
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        </Card>
      )}

      {packet.status === 'loading' && <StateBanner kind="loading" message="加载 Crash Packet..." />}
      {packet.status === 'error' && <StateBanner kind="error" message={`Crash Packet 失败：${packet.error}`} />}
      {packet.status === 'ready' && (
        <Card className="flex flex-col gap-2">
          <h2 className="text-sm font-medium">Crash Packet 详情</h2>
          <pre className="max-h-72 overflow-auto rounded bg-[var(--bg)] p-3 text-[11px] text-[var(--fg-muted)]">
            {JSON.stringify(packet.data, null, 2)}
          </pre>
        </Card>
      )}
    </div>
  );
}
