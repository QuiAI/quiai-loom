import { useCallback, useEffect, useState } from 'react';
import {
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Copy,
  ExternalLink,
  Loader2,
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
  const [{ stage: authStage, qr: authQr, url: authUrl, message: authMessage }, setAuthProgress]
    = useState({ stage: '', qr: '', url: '', message: '' });
  const [showSelfBuilt, setShowSelfBuilt] = useState(false);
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

  const STAGE_LABELS: Record<string, string> = {
    install: '正在高速安装飞书官方 CLI（lark-cli）…',
    setup: '正在初始化飞书应用绑定，请扫码或打开链接确认…',
    authorize: '请使用手机飞书扫描下方二维码完成个人授权',
  };

  const handleQrLogin = async (mode: 'oauth-qr' | 'lark-cli' | 'self-built') => {
    setLoginBusy(true);
    setAuthProgress({
      stage: mode === 'self-built' ? 'authorize' : session.cliInstalled ? 'setup' : 'install',
      qr: '',
      url: '',
      message: mode === 'self-built' ? '正在校验自建应用凭证…' : '',
    });
    try {
      const res = await feishuBridge.startLogin({
        mode,
        appId: mode === 'self-built' ? appId.trim() : undefined,
        appSecret: mode === 'self-built' ? appSecret.trim() : undefined,
        onProgress: (p: FeishuProgress) => setAuthProgress((previous) => {
          const stage = p.stage || previous.stage;
          const nextQr = [p.qr, p.qrUrl].find((value) => value?.startsWith('data:image/png;base64,'));
          const nextUrl = [p.url, p.qrUrl].find((value) => value && /^https:\/\//i.test(value));
          const newChallenge = stage !== previous.stage || Boolean(nextUrl && nextUrl !== previous.url);
          return {
            stage,
            qr: nextQr || (newChallenge ? '' : previous.qr),
            url: nextUrl || (newChallenge ? '' : previous.url),
            message: p.message || (newChallenge ? '' : previous.message),
          };
        }),
      });
      setSession(res);
      setAuthProgress({ stage: '', qr: '', url: '', message: '' });
      toast.success(`飞书已连接${res.userName ? `：${res.userName}` : ''}`);
    } catch (err) {
      setAuthProgress({ stage: '', qr: '', url: '', message: '' });
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setLoginBusy(false);
    }
  };

  const handleCopyAuthUrl = async () => {
    if (!authUrl) return;
    try {
      await navigator.clipboard.writeText(authUrl);
      toast.success('授权链接已复制到剪贴板');
    } catch {
      toast.error('复制失败，请点击「在浏览器打开授权页」');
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
              {!session.cliInstalled && !loginBusy && (
                <span className="text-[11px] text-[var(--fg-muted)]">首次登录将自动安装 lark-cli</span>
              )}
              <Button variant="primary" size="sm" disabled={loginBusy} onClick={() => void handleQrLogin('lark-cli')}>
                {loginBusy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <QrCode className="h-3.5 w-3.5" />}
                {loginBusy ? '等待扫码授权…' : '飞书扫码登录'}
              </Button>
            </div>
          )}
        </div>

        {(loginBusy || authQr || authUrl) && !session.loggedIn && (
          <div className="space-y-3 rounded-xl border border-[var(--neon-border)] bg-[var(--bg)]/80 p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-xs font-medium">
                <Loader2 className="h-3.5 w-3.5 animate-spin text-[var(--neon)]" />
                <span>{STAGE_LABELS[authStage] || authMessage || '正在准备飞书授权…'}</span>
              </div>
              <div className="flex items-center gap-1.5 text-[10px] font-mono">
                {(['install', 'setup', 'authorize'] as const).map((step, i) => {
                  const labels = ['1. 安装 CLI', '2. 绑定应用', '3. 扫码授权'];
                  const order = { install: 0, setup: 1, authorize: 2 };
                  const curIdx = order[authStage as keyof typeof order] ?? 0;
                  const active = i === curIdx;
                  const done = i < curIdx;
                  return (
                    <span
                      key={step}
                      className={`rounded px-1.5 py-0.5 ${
                        active
                          ? 'bg-[var(--neon-soft)] text-[var(--ok-fg)] border border-[var(--neon-border)]'
                          : done
                            ? 'text-emerald-500'
                            : 'text-[var(--fg-muted)] opacity-60'
                      }`}
                    >
                      {labels[i]}
                    </span>
                  );
                })}
              </div>
            </div>

            {(authQr || authUrl) && (
              <div className="flex flex-col items-center gap-3 rounded-lg border border-[var(--border)] bg-[var(--surface)] p-4 sm:flex-row sm:items-start">
                {authQr ? (
                  <div className="shrink-0 rounded-xl bg-white p-2.5 shadow-sm">
                    <img src={authQr} alt="飞书扫码授权二维码" className="h-44 w-44 object-contain" />
                  </div>
                ) : (
                  <div className="flex h-36 w-36 shrink-0 flex-col items-center justify-center gap-1.5 rounded-xl border border-dashed border-[var(--border)] bg-[var(--bg)] text-[11px] text-[var(--fg-muted)]">
                    <QrCode className="h-6 w-6 opacity-60" />
                    <span>二维码生成中…</span>
                  </div>
                )}
                <div className="min-w-0 flex-1 space-y-2.5 text-xs">
                  <div className="font-medium">
                    {authStage === 'setup'
                      ? '第 1 次扫码：绑定飞书官方 CLI 应用'
                      : '请打开手机飞书扫一扫，确认授权后将自动完成登录'}
                  </div>
                  <p className="text-[11px] leading-relaxed text-[var(--fg-muted)]">
                    如果手机扫码不方便，也可以直接点下方按钮在电脑浏览器里一键确认授权。
                  </p>
                  {authUrl && (
                    <div className="flex flex-wrap items-center gap-2 pt-1">
                      <Button
                        variant="primary"
                        size="sm"
                        onClick={() => void sourcesBridge.openUrl(authUrl)}
                      >
                        <ExternalLink className="h-3.5 w-3.5" />
                        在浏览器打开授权页
                      </Button>
                      <Button variant="outline" size="sm" onClick={() => void handleCopyAuthUrl()}>
                        <Copy className="h-3.5 w-3.5" />
                        复制授权链接
                      </Button>
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>
        )}

        {!session.loggedIn && (
          <div className="border-t border-[var(--border)] pt-2.5">
            <button
              type="button"
              onClick={() => setShowSelfBuilt((v) => !v)}
              className="inline-flex items-center gap-1 text-[11px] text-[var(--fg-muted)] hover:text-[var(--fg)]"
            >
              {showSelfBuilt ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
              高级选项：使用飞书自建应用凭证（App ID / Secret）
            </button>
            {showSelfBuilt && (
              <div className="mt-2.5 grid grid-cols-1 gap-2 sm:grid-cols-3">
                <input
                  value={appId}
                  onChange={(e) => setAppId(e.target.value)}
                  placeholder="自建应用 App ID"
                  className="h-8 rounded-md border border-[var(--border)] bg-transparent px-2.5 text-xs"
                />
                <input
                  type="password"
                  value={appSecret}
                  onChange={(e) => setAppSecret(e.target.value)}
                  placeholder="自建应用 App Secret"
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