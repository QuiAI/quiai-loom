import { useEffect, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { pluginsBridge } from '@/bridge/plugins';
import type { AsyncState } from '@/bridge/types';
import { Badge, Button, Card, StateBanner } from '@/components/ui/primitives';
import { usePluginDirectory } from '@/stores/useAppStore';

interface Profile {
  name: string;
  schema?: string;
  timeout?: number;
}

interface TableRef {
  schema: string;
  table: string;
}

interface TableColumn {
  name: string;
  type: string;
  primary?: boolean;
  nullable?: boolean;
  comment?: string;
}

interface TablePreview {
  columns: TableColumn[];
  rows: unknown[][];
}

function errText(err: unknown): string {
  if (err instanceof Error) return err.message;
  if (err && typeof err === 'object') {
    const o = err as Record<string, unknown>;
    if (typeof o.message === 'string') return o.message;
  }
  return typeof err === 'string' ? err : '读取失败';
}

function cellText(value: unknown): string {
  return value === null ? 'NULL' : typeof value === 'object' ? JSON.stringify(value) : String(value);
}

export function DatabasePage() {
  const projectRoot = usePluginDirectory('dbhub');
  const [profile, setProfile] = useState<Profile | null>(null);
  const [tables, setTables] = useState<AsyncState<TableRef[]>>({ status: 'idle' });
  const [selected, setSelected] = useState<TableRef | null>(null);
  const [preview, setPreview] = useState<AsyncState<TablePreview>>({ status: 'idle' });
  const [filter, setFilter] = useState('');
  const [busy, setBusy] = useState(false);

  const loadTables = async () => {
    setBusy(true);
    setTables({ status: 'loading' });
    setSelected(null);
    setPreview({ status: 'idle' });
    try {
      const settings = await pluginsBridge.pluginData<{ profiles?: Profile[] }>(projectRoot, 'dbhub', {
        action: 'settings',
      });
      const active = settings.profiles?.[0] ?? null;
      setProfile(active);
      if (!active) {
        setTables({ status: 'empty', message: '尚未配置数据库连接，请先在 DBHub 插件配置中保存连接串' });
        return;
      }
      const res = await pluginsBridge.pluginData<{ tables?: unknown }>(projectRoot, 'dbhub', {
        action: 'tables',
        name: active.name,
      });
      const list = (Array.isArray(res.tables) ? res.tables : [])
        .filter((t): t is Record<string, unknown> => Boolean(t && typeof t === 'object'))
        .map((t) => ({ schema: String(t.schema ?? ''), table: String(t.table ?? '') }))
        .filter((t) => t.table);
      if (list.length === 0) {
        setTables({ status: 'empty', message: '当前连接下未发现数据表' });
        return;
      }
      setTables({ status: 'ready', data: list });
    } catch (err) {
      setTables({ status: 'error', error: errText(err) });
    } finally {
      setBusy(false);
    }
  };

  useEffect(() => {
    void loadTables();
  }, [projectRoot]);

  const inspectTable = async (item: TableRef) => {
    if (!profile) return;
    setSelected(item);
    setPreview({ status: 'loading' });
    try {
      const data = await pluginsBridge.pluginData<TablePreview>(projectRoot, 'dbhub', {
        action: 'preview',
        name: profile.name,
        schema: item.schema,
        table: item.table,
      });
      setPreview({
        status: 'ready',
        data: {
          columns: Array.isArray(data.columns) ? data.columns : [],
          rows: Array.isArray(data.rows) ? data.rows : [],
        },
      });
    } catch (err) {
      setPreview({ status: 'error', error: errText(err) });
    }
  };

  const activeSchema = profile?.schema ?? '';
  const visibleTables =
    tables.status === 'ready'
      ? tables.data.filter(
          (t) =>
            (!activeSchema || activeSchema === t.schema) &&
            `${t.schema}.${t.table}`.toLowerCase().includes(filter.trim().toLowerCase()),
        )
      : [];

  return (
    <div className="mx-auto flex max-w-5xl flex-col gap-4">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-lg font-semibold">DBHub 数据库</h1>
          <p className="text-xs text-[var(--fg-muted)]">
            只读模式 · 数据表检索与只读快照预览{profile ? ` · 当前连接：${profile.name}` : ''}
          </p>
        </div>
        <Button variant="outline" disabled={busy} onClick={() => void loadTables()}>
          <RefreshCw className="h-3.5 w-3.5" />
          <span>刷新表列表</span>
        </Button>
      </div>

      <input
        value={filter}
        onChange={(e) => setFilter(e.target.value)}
        placeholder="按表名筛选..."
        aria-label="搜索数据表"
        className="h-8 rounded-md border border-[var(--border)] bg-[var(--bg)] px-2.5 text-xs outline-none"
      />

      {tables.status === 'loading' && <StateBanner kind="loading" message="读取数据表列表..." />}
      {tables.status === 'empty' && <StateBanner kind="empty" message={tables.message ?? '无数据表'} />}
      {tables.status === 'error' && <StateBanner kind="error" message={`DBHub 读取失败：${tables.error}`} />}
      {tables.status === 'ready' && (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
          <Card className="max-h-96 overflow-auto md:col-span-1">
            <div className="mb-2 flex items-center justify-between">
              <span className="text-xs font-medium">数据表</span>
              <Badge>{visibleTables.length}</Badge>
            </div>
            {visibleTables.length === 0 ? (
              <StateBanner kind="empty" message="没有匹配的数据表" />
            ) : (
              <ul className="flex flex-col gap-1 text-xs">
                {visibleTables.map((t) => {
                  const key = `${t.schema}.${t.table}`;
                  const active = selected?.schema === t.schema && selected?.table === t.table;
                  return (
                    <li key={key}>
                      <button
                        onClick={() => void inspectTable(t)}
                        aria-pressed={active}
                        className={`w-full truncate rounded px-2 py-1 text-left font-mono cursor-pointer ${
                          active
                            ? 'bg-[var(--accent)] text-[var(--accent-fg)]'
                            : 'hover:bg-[var(--surface)]'
                        }`}
                      >
                        {key}
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </Card>
          <Card className="flex flex-col gap-3 md:col-span-2">
            <h2 className="text-xs font-medium">
              {selected ? `表预览：${selected.schema}.${selected.table}` : '选择左侧数据表预览'}
            </h2>
            {preview.status === 'loading' && <StateBanner kind="loading" message="加载表结构与样本数据..." />}
            {preview.status === 'error' && <StateBanner kind="error" message={`预览失败：${preview.error}`} />}
            {preview.status === 'ready' && (
              <>
                <div className="overflow-auto">
                  <table className="w-full text-left text-[11px]">
                    <thead className="text-[var(--fg-muted)]">
                      <tr>
                        <th className="px-2 py-1 font-medium">字段名</th>
                        <th className="px-2 py-1 font-medium">类型</th>
                        <th className="px-2 py-1 font-medium">可空</th>
                        <th className="px-2 py-1 font-medium">主键</th>
                        <th className="px-2 py-1 font-medium">注释</th>
                      </tr>
                    </thead>
                    <tbody>
                      {preview.data.columns.map((c) => (
                        <tr key={c.name} className="border-t border-[var(--border)]">
                          <td className="px-2 py-1 font-mono">{c.name}</td>
                          <td className="px-2 py-1">{c.type || '—'}</td>
                          <td className="px-2 py-1">{c.nullable ? '是' : '否'}</td>
                          <td className="px-2 py-1">{c.primary ? '是' : '—'}</td>
                          <td className="px-2 py-1">{c.comment || '—'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <div className="flex flex-col gap-1">
                  <span className="text-[11px] text-[var(--fg-muted)]">
                    只读样例 · {preview.data.rows.length} / 20 行
                  </span>
                  <div className="max-h-64 overflow-auto">
                    <table className="w-full text-left text-[11px]">
                      <thead className="text-[var(--fg-muted)]">
                        <tr>
                          {preview.data.columns.map((c) => (
                            <th key={c.name} className="px-2 py-1 font-medium">
                              {c.name}
                            </th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        {preview.data.rows.map((row, index) => (
                          <tr key={index} className="border-t border-[var(--border)]">
                            {row.map((value, i) => (
                              <td key={i} className="max-w-[240px] truncate px-2 py-1 font-mono" title={cellText(value)}>
                                {cellText(value)}
                              </td>
                            ))}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                    {preview.data.rows.length === 0 && (
                      <p className="py-2 text-[11px] text-[var(--fg-muted)]">这张表暂无数据。</p>
                    )}
                  </div>
                </div>
              </>
            )}
          </Card>
        </div>
      )}
    </div>
  );
}
