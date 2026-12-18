import { useCallback, useEffect, useState } from 'react';
import {
  CheckCircle2,
  ExternalLink,
  LogOut,
  Plus,
  QrCode,
  RefreshCw,
  Save,
  Table2,
  Trash2,
} from 'lucide-react';
import { toast } from 'sonner';
import {
  feishuBridge,
  type FeishuProgress,
  type FeishuRow,
  type FeishuSessionState,
  type FeishuTable,
} from '@/bridge/feishu';
import { sourcesBridge, type WorkspaceSourceItem } from '@/bridge/sources';
import { Badge, Button, Card, StateBanner } from '@/components/ui/primitives';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { FeishuTasksPanel } from '@/components/FeishuTasksPanel';
import { useAppStore } from '@/stores/useAppStore';

/** Cell display: unwrap Feishu person/link/text objects instead of dumping JSON. */
function displayValue(value: unknown): string {
  if (value == null) return '';
  if (Array.isArray(value)) return value.map(displayValue).filter(Boolean).join('、');
  if (typeof value === 'object') {
    const v = value as Record<string, unknown>;
    return String(v.name ?? v.en_name ?? v.text ?? v.link ?? JSON.stringify(v));
  }
  return String(value);
}

export function FeishuPage() {
  const { projectRoot } = useAppStore();
  const [session, setSession] = useState<FeishuSessionState>({ loggedIn: false });
  const [loadingSession, setLoadingSession] = useState(false);
  const [loginBusy, setLoginBusy] = useState(false);
  const [progressLogs, setProgressLogs] = useState<FeishuProgress[]>([]);
  const [appId, setAppId] = useState('');
  const [appSecret, setAppSecret] = useState('');

  const [feishuSources, setFeishuSources] = useState<WorkspaceSourceItem[]>([]);
  const [tableUrl, setTableUrl] = useState('');
  const [table, setTable] = useState<FeishuTable | null>(null);
  const [loadingTable, setLoadingTable] = useState(false);
  const [tableError, setTableError] = useState('');

  const [editingRowId, setEditingRowId] = useState<string | null>(null);
  const [draftValues, setDraftValues] = useState<Record<string, string>>({});
  const [initialDraft, setInitialDraft] = useState<Record<string, string>>({});
  const [creating, setCreating] = useState(false);
  const [mutating, setMutating] = useState(false);
  const [confirmDeleteRow, setConfirmDeleteRow] = useState<FeishuRow | null>(null);

  const loadSession = useCallback(async () => {
    setLoadingSession(true);
    try {
      const st = await feishuBridge.getSessionStatus();
      setSession(st);
    } finally {
      setLoadingSession(false);
    }
  }, []);

  useEffect(() => {
    void loadSession();
  }, [loadSession]);

  useEffect(() => {
    if (!projectRoot) {
      setFeishuSources([]);
      return;
    }
    void sourcesBridge
      .querySources(projectRoot)
      .then((list) =>
        setFeishuSources(
          list.filter((s) => /feishu\.cn|larksuite\.com/i.test(s.url) || s.kind?.includes('feishu')),
        ),
      )
      .catch(() => setFeishuSources([]));
  }, [projectRoot]);

  const handleQrLogin = async (mode: 'oauth-qr' | 'lark-cli' | 'self-built') => {
    setLoginBusy(true);
    setProgressLogs([]);
    try {
      const res = await feishuBridge.startLogin({
        mode,
        appId: mode === 'self-built' ? appId.trim() : undefined,
        appSecret: mode === 'self-built' ? appSecret.trim() : undefined,
        onProgress: (p) => setProgressLogs((prev) => [...prev.slice(-8), p]),
      });
      setSession(res);
      toast.success(`飞书已连接${res.userName ? `：${res.userName}` : ''}`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setLoginBusy(false);
    }
  };

  const handleLogout = async () => {
    try {
      await feishuBridge.logout();
      setSession({ loggedIn: false });
      toast.success('已退出飞书登录');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    }
  };

  const handleLoadTable = async (urlToLoad = tableUrl) => {
    const clean = urlToLoad.trim();
    if (!clean) {
      toast.error('请先输入飞书多维表格 / 电子表格 / 文档链接');
      return;
    }
    setTableUrl(clean);
    setLoadingTable(true);
    setTableError('');
    setEditingRowId(null);
    setCreating(false);
    try {
      const data = await feishuBridge.listTable(clean, projectRoot || undefined);
      setTable(data);
    } catch (err) {
      setTable(null);
      setTableError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoadingTable(false);
    }
  };

  const startEdit = (row: FeishuRow) => {
    const next: Record<string, string> = {};
    for (const f of table?.fields ?? []) {
      if (f.type === 'readonly') continue;
      next[f.key] = displayValue(row.values[f.key]);
    }
    setEditingRowId(row.id);
    setCreating(false);
    setInitialDraft(next);
    setDraftValues(next);
  };

  const startCreate = () => {
    const next: Record<string, string> = {};
    for (const f of table?.fields ?? []) {
      if (f.type !== 'readonly') next[f.key] = '';
    }
    setCreating(true);
    setEditingRowId(null);
    setInitialDraft({});
    setDraftValues(next);
  };

  const buildPayloadFields = (onlyChanged = false) => {
    const out: Record<string, unknown> = {};
    for (const f of table?.fields ?? []) {
      if (f.type === 'readonly') continue;
      const raw = draftValues[f.key] ?? '';
      // Untouched fields (e.g. person / attachment objects) must not be rewritten as text.
      if (onlyChanged && raw === (initialDraft[f.key] ?? '')) continue;
      if (f.type === 'number') {
        const n = Number(raw);
        out[f.key] = raw.trim() === '' || Number.isNaN(n) ? null : n;
      } else if (f.type === 'checkbox') {
        out[f.key] = raw === 'true' || raw === '1';
      } else if (f.type === 'multi') {
        out[f.key] = raw
          .split(/[,，]/)
          .map((s) => s.trim())
          .filter(Boolean);
      } else {
        out[f.key] = raw;
      }
    }
    return out;
  };

  const handleSaveRow = async () => {
    if (!table) return;
    setMutating(true);
    try {
      if (creating) {
        await feishuBridge.mutateRow(
          'create',
          tableUrl,
          { tableId: table.id, fields: buildPayloadFields() },
          true,
          projectRoot || undefined,
        );
        toast.success('已新增飞书记录');
      } else if (editingRowId) {
        const existing = table.rows.find((r) => r.id === editingRowId);
        const changedFields = buildPayloadFields(true);
        if (Object.keys(changedFields).length === 0) {
          toast.message('没有修改任何字段');
          setEditingRowId(null);
          return;
        }
        await feishuBridge.mutateRow(
          'update',
          tableUrl,
          { tableId: table.id, id: editingRowId, fields: changedFields, stamp: existing?.stamp },
          true,
          projectRoot || undefined,
        );
        toast.success('已更新飞书记录');
      }
      setCreating(false);
      setEditingRowId(null);
      await handleLoadTable(tableUrl);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setMutating(false);
    }
  };

  const handleDeleteRow = (row: FeishuRow) => {
    if (!table) return;
    setConfirmDeleteRow(row);
  };

  const confirmDeleteFeishuRow = async () => {
    if (!table || !confirmDeleteRow) return;
    const row = confirmDeleteRow;
    setMutating(true);
    try {
      await feishuBridge.mutateRow(
        'delete',
        tableUrl,
        { tableId: table.id, id: row.id, stamp: row.stamp },
        true,
        projectRoot || undefined,
      );
      toast.success('已删除飞书记录');
      setConfirmDeleteRow(null);
      await handleLoadTable(tableUrl);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setMutating(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="text-lg font-semibold tracking-tight">飞书连接与多维表格</h1>
          <p className="text-xs text-[var(--fg-muted)]">
            真实扫码授权 / 自建应用凭证登录，直接读写飞书多维表格、电子表格与云文档
          </p>
        </div>
        <Button variant="outline" size="sm" onClick={() => void loadSession()} disabled={loadingSession}>
          <RefreshCw className={`h-3.5 w-3.5 ${loadingSession ? 'animate-spin' : ''}`} />
          刷新状态
        </Button>
      </div>

      <Card className="space-y-3 p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Badge tone={session.loggedIn ? 'success' : 'warning'}>
              {session.loggedIn ? '已连接' : '未登录'}
            </Badge>
            <span className="text-sm font-medium">
              {session.loggedIn
                ? `${session.userName ?? '飞书账号'} (${session.authMode ?? 'oauth-qr'})`
                : '尚未建立飞书会话'}
            </span>
            {session.cliInstalled && <Badge tone="neutral">lark-cli 已就绪</Badge>}
          </div>
          {session.loggedIn ? (
            <Button variant="outline" size="sm" onClick={() => void handleLogout()}>
              <LogOut className="h-3.5 w-3.5" />
              退出登录
            </Button>
          ) : (
            <div className="flex flex-wrap items-center gap-2">
              <Button variant="primary" size="sm" disabled={loginBusy} onClick={() => void handleQrLogin('oauth-qr')}>
                <QrCode className="h-3.5 w-3.5" />
                {loginBusy ? '等待扫码授权…' : '飞书扫码登录'}
              </Button>
              <Button variant="outline" size="sm" disabled={loginBusy} onClick={() => void handleQrLogin('lark-cli')}>
                使用 lark-cli 登录
              </Button>
            </div>
          )}
        </div>

        {!session.loggedIn && (
          <div className="grid grid-cols-1 gap-2 border-t border-[var(--border)] pt-3 sm:grid-cols-3">
            <input
              value={appId}
              onChange={(e) => setAppId(e.target.value)}
              placeholder="自建应用 App ID（可选）"
              className="h-8 rounded-md border border-[var(--border)] bg-transparent px-2.5 text-xs"
            />
            <input
              type="password"
              value={appSecret}
              onChange={(e) => setAppSecret(e.target.value)}
              placeholder="自建应用 App Secret（可选）"
              className="h-8 rounded-md border border-[var(--border)] bg-transparent px-2.5 text-xs"
            />
            <Button
              variant="outline"
              size="sm"
              disabled={loginBusy || !appId.trim() || !appSecret.trim()}
              onClick={() => void handleQrLogin('self-built')}
            >
              <CheckCircle2 className="h-3.5 w-3.5" />
              保存自建应用凭证
            </Button>
          </div>
        )}

        {progressLogs.length > 0 && (
          <div className="space-y-1 rounded-md bg-[var(--surface)] p-2.5 font-mono text-[11px]">
            {progressLogs.map((p, idx) => (
              <div key={idx} className="flex items-center justify-between gap-2">
                <span>{p.message ?? p.stage ?? JSON.stringify(p)}</span>
                {(p.url || p.qrUrl) && (
                  <button
                    type="button"
                    className="inline-flex items-center gap-1 underline"
                    onClick={() => void sourcesBridge.openUrl(p.url || p.qrUrl || '')}
                  >
                    打开授权页 <ExternalLink className="h-3 w-3" />
                  </button>
                )}
              </div>
            ))}
          </div>
        )}
      </Card>

      <Card className="space-y-3 p-4">
        <div className="flex flex-wrap items-center gap-2">
          <Table2 className="h-4 w-4 text-[var(--fg-muted)]" />
          <span className="text-sm font-medium">飞书多维表格 / 电子表格 / 文档读写</span>
        </div>

        {feishuSources.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5 text-xs">
            <span className="text-[var(--fg-muted)]">快捷资料源：</span>
            {feishuSources.map((s) => (
              <Button key={s.alias} variant="outline" size="sm" onClick={() => void handleLoadTable(s.url)}>
                {s.label || s.alias}
              </Button>
            ))}
          </div>
        )}

        <div className="flex gap-2">
          <input
            value={tableUrl}
            onChange={(e) => setTableUrl(e.target.value)}
            placeholder="粘贴飞书多维表格 / 电子表格 / 云文档 URL…"
            className="h-8 flex-1 rounded-md border border-[var(--border)] bg-transparent px-2.5 text-xs"
          />
          <Button variant="primary" size="sm" disabled={loadingTable} onClick={() => void handleLoadTable()}>
            {loadingTable ? '加载中…' : '打开'}
          </Button>
        </div>

        {tableError && <StateBanner kind="error" title="读取飞书数据失败" description={tableError} />}

        {table && (
          <div className="space-y-3 pt-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <span className="text-sm font-semibold">{table.title || table.id}</span>
                <Badge tone="neutral">{table.kind}</Badge>
                <span className="text-xs text-[var(--fg-muted)]">
                  {table.rows.length} 行 · {table.fields.length} 列
                </span>
              </div>
              {(table.kind === 'bitable' || table.kind === 'sheets') && (
                <Button variant="outline" size="sm" onClick={startCreate} disabled={mutating}>
                  <Plus className="h-3.5 w-3.5" />
                  新增记录
                </Button>
              )}
            </div>

            {(creating || editingRowId) && (
              <div className="space-y-2 rounded-md border border-[var(--border)] bg-[var(--surface)]/40 p-3">
                <div className="text-xs font-medium">{creating ? '新增记录' : `编辑记录 ${editingRowId}`}</div>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  {table.fields
                    .filter((f) => f.type !== 'readonly')
                    .map((f) => (
                      <label key={f.key} className="space-y-1 text-xs">
                        <span className="text-[var(--fg-muted)]">
                          {f.label} ({f.type})
                        </span>
                        {f.options && f.options.length > 0 && f.type === 'select' ? (
                          <select
                            value={draftValues[f.key] ?? ''}
                            onChange={(e) => setDraftValues((prev) => ({ ...prev, [f.key]: e.target.value }))}
                            className="h-8 w-full rounded border border-[var(--border)] bg-[var(--bg)] px-2 text-xs"
                          >
                            <option value="">—</option>
                            {f.options.map((opt) => (
                              <option key={opt} value={opt}>
                                {opt}
                              </option>
                            ))}
                          </select>
                        ) : (
                          <input
                            value={draftValues[f.key] ?? ''}
                            onChange={(e) => setDraftValues((prev) => ({ ...prev, [f.key]: e.target.value }))}
                            className="h-8 w-full rounded border border-[var(--border)] bg-[var(--bg)] px-2 text-xs"
                          />
                        )}
                      </label>
                    ))}
                </div>
                <div className="flex justify-end gap-2 pt-1">
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => {
                      setCreating(false);
                      setEditingRowId(null);
                    }}
                  >
                    取消
                  </Button>
                  <Button variant="primary" size="sm" disabled={mutating} onClick={() => void handleSaveRow()}>
                    <Save className="h-3.5 w-3.5" />
                    {mutating ? '写入中…' : '确认写入'}
                  </Button>
                </div>
              </div>
            )}

            {table.content ? (
              <pre className="max-h-96 overflow-auto whitespace-pre-wrap rounded-md border border-[var(--border)] p-3 text-xs leading-relaxed">
                {table.content}
              </pre>
            ) : (
              <div className="overflow-x-auto rounded-md border border-[var(--border)]">
                <table className="w-full border-collapse text-left text-xs">
                  <thead>
                    <tr className="border-b border-[var(--border)] bg-[var(--surface)]/50">
                      {table.fields.map((f) => (
                        <th key={f.key} className="whitespace-nowrap px-2.5 py-2 font-medium">
                          {f.label}
                        </th>
                      ))}
                      <th className="w-24 px-2.5 py-2 font-medium">操作</th>
                    </tr>
                  </thead>
                  <tbody>
                    {table.rows.map((row) => (
                      <tr key={row.id} className="border-b border-[var(--border)] last:border-0">
                        {table.fields.map((f) => {
                          const text = displayValue(row.values[f.key]);
                          return (
                            <td key={f.key} className="max-w-[220px] truncate px-2.5 py-2" title={text}>
                              {text || '—'}
                            </td>
                          );
                        })}
                        <td className="whitespace-nowrap px-2.5 py-2">
                          <div className="flex items-center gap-1">
                            <Button variant="outline" size="sm" onClick={() => startEdit(row)}>
                              编辑
                            </Button>
                            <Button variant="outline" size="sm" onClick={() => void handleDeleteRow(row)}>
                              <Trash2 className="h-3 w-3" />
                            </Button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}
      </Card>
      <FeishuTasksPanel />
    
      <Dialog open={Boolean(confirmDeleteRow)} onOpenChange={(next) => !next && !mutating && setConfirmDeleteRow(null)}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle>确认删除飞书记录</DialogTitle>
            <DialogDescription>
              将从飞书原表删除记录 {confirmDeleteRow?.id}（后续可在「监控 → 操作历史与回滚」恢复）。
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" size="sm" disabled={mutating} onClick={() => setConfirmDeleteRow(null)}>
              取消
            </Button>
            <Button variant="destructive" size="sm" disabled={mutating} onClick={() => void confirmDeleteFeishuRow()}>
              {mutating ? '删除中…' : '确认删除'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}