import type { DirectoryWorkspace } from '@quiai/loom-protocol';
import { folderLabel } from '@/lib/workspaceReads';
import { FeishuWebTasksPanel, PasteWebGrid } from '@/components/FeishuWebData';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  CheckCircle2,
  ChevronDown,
  ChevronRight,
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
  feishuAuthError,
  openFeishuAuthorization,
  type FeishuProgress,
  type FeishuRow,
  type FeishuSessionState,
  type FeishuTable,
} from '@/bridge/feishu';
import { SourceWorkbench } from '@/pages/SourceWorkbench';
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

export function FeishuPage({ projectRoot, group, onConnected }: { projectRoot: string; group?: DirectoryWorkspace; onConnected?: () => void }) {
  const [session, setSession] = useState<FeishuSessionState>({ loggedIn: false });
  const [loadingSession, setLoadingSession] = useState(true);
  const [mode, setMode] = useState<'web' | 'browser' | 'lark-cli' | 'self-built'>();
  const loginBusy = Boolean(mode);
  const webOnly = session.authMode === 'web';
  const [opening, setOpening] = useState(false);
  const [offerBrowser, setOfferBrowser] = useState(false);
  const [progress, setProgress] = useState<FeishuProgress>({});
  const [authError, setAuthError] = useState('');
  const [cancelling, setCancelling] = useState(false);
  const [confirmLogout, setConfirmLogout] = useState(false);
  const pending = useRef<AbortController | null>(null);
  const generation = useRef(0);
  const [showSelfBuilt, setShowSelfBuilt] = useState(false);
  const [appId, setAppId] = useState('');
  const [appSecret, setAppSecret] = useState('');

  const [filter, setFilter] = useState('');
  const [limit, setLimit] = useState(100);
  const [tableRoot, setTableRoot] = useState(projectRoot);
  const [tableUrl, setTableUrl] = useState('');
  const [table, setTable] = useState<FeishuTable | null>(null);
  const visibleRows = table?.rows.filter(row => !webOnly || !filter.trim() ||
    Object.values(row.values).some(value => displayValue(value).toLowerCase().includes(filter.trim().toLowerCase()))) ?? [];
  const [loadingTable, setLoadingTable] = useState(false);
  const [tableError, setTableError] = useState('');

  const [editingRowId, setEditingRowId] = useState<string | null>(null);
  const [draftValues, setDraftValues] = useState<Record<string, string>>({});
  const [initialDraft, setInitialDraft] = useState<Record<string, string>>({});
  const [creating, setCreating] = useState(false);
  const [mutating, setMutating] = useState(false);
  const [confirmDeleteRow, setConfirmDeleteRow] = useState<FeishuRow | null>(null);

  const loadSession = useCallback(async () => {
    const request = ++generation.current;
    setLoadingSession(true);
    setAuthError('');
    const status = await feishuBridge.getSessionStatus();
    if (request !== generation.current) return;
    setSession(status);
    setLoadingSession(false);
  }, []);

  useEffect(() => {
    void loadSession();
    return () => {
      generation.current++;
      pending.current?.abort();
    };
  }, [loadSession]);

  const startLogin = async (method: 'web' | 'browser' | 'lark-cli' | 'self-built') => {
    if (pending.current || (loadingSession && method !== 'web' && method !== 'browser')) return;
    setLoadingSession(false);
    setOfferBrowser(false);
    const controller = new AbortController();
    pending.current = controller;
    const request = ++generation.current;
    setMode(method);
    setSession(previous => ({ ...previous, error: undefined }));
    setAuthError('');
    setProgress({});
    try {
      const result = await feishuBridge.startLogin({
        mode: method,
        signal: controller.signal,
        appId: method === 'self-built' ? appId.trim() : undefined,
        appSecret: method === 'self-built' ? appSecret.trim() : undefined,
        onProgress: event => {
          setProgress(event);
          if (method === 'web' && event.stage === 'authorize') setOfferBrowser(true);
        },
      });
      if (request !== generation.current) return;
      setSession(result);
      setTable(null);
      setTableError('');
      setOfferBrowser(false);
      setAuthError('');
      setAppSecret('');
      setShowSelfBuilt(false);
      toast.success(`飞书已连接${result.userName ? `：${result.userName}` : ''}`);
      onConnected?.();
    } catch (error) {
      if (request !== generation.current) return;
      const message = feishuAuthError(error);
      setAuthError(message);
      setProgress({});
      if (method === 'web' || method === 'browser') return;
      // Approval can win a race with cancellation. Reconcile with the actual profile.
      const status = await feishuBridge.getSessionStatus();
      if (request === generation.current) setSession(status);
    } finally {
      pending.current = null;
      if (request === generation.current) {
        setMode(undefined);
        setCancelling(false);
        setProgress({});
      }
    }
  };

  const reopenAuthorization = async () => {
    if (!progress.url) return;
    const current = pending.current;
    let message: string | undefined;
    try {
      await openFeishuAuthorization(progress.url);
    } catch (error) {
      message = feishuAuthError(error);
    }
    if (current === pending.current) {
      setProgress(previous => previous.url === progress.url && previous.stage === progress.stage
        ? { ...previous, message } : previous);
    }
  };

  const cancelLogin = async () => {
    if (!progress.loginId) return;
    const current = pending.current;
    setCancelling(true);
    try {
      await feishuBridge.cancelLogin(progress.loginId);
    } catch (error) {
      if (current !== pending.current) return;
      setCancelling(false);
      setAuthError(feishuAuthError(error));
    }
  };

  const handleLogout = async () => {
    setLoadingSession(true);
    setAuthError('');
    try {
      await feishuBridge.logout();
      setTable(null);
      setTableUrl('');
      setTableError('');
      setDraftValues({});
      setInitialDraft({});
      setEditingRowId(null);
      setCreating(false);
      const status = webOnly || session.authMode === 'oauth-qr' ? { loggedIn: false, error: '' } : await feishuBridge.getSessionStatus();
      setSession(status);
      if (status.loggedIn || status.error) throw new Error(status.error || '飞书仍处于登录状态，请重试。');
      toast.success('已退出飞书登录');
    } catch (error) {
      setAuthError(feishuAuthError(error));
    } finally {
      setConfirmLogout(false);
      setLoadingSession(false);
    }
  };

  const openWeb = async () => {
    if (opening || !tableUrl.trim()) return;
    setOpening(true);
    setTableError('');
    try { await feishuBridge.openWeb(tableUrl.trim()); }
    catch (error) { setTableError(feishuAuthError(error)); }
    finally { setOpening(false); }
  };

  const handleLoadTable = async (urlToLoad = tableUrl, owner = tableRoot) => {
    if (loadingTable || mutating || opening || (webOnly && !session.loggedIn)) return;
    const clean = urlToLoad.trim();
    if (!clean) {
      toast.error('请先输入飞书多维表格 / 电子表格 / 文档链接');
      return;
    }
    setTableUrl(clean);
    setTableRoot(owner);
    setFilter('');
    setLimit(100);
    setTable(null);
    setLoadingTable(true);
    setTableError('');
    setEditingRowId(null);
    setCreating(false);
    try {
      const data = webOnly ? await feishuBridge.readWeb(clean) : await feishuBridge.listTable(clean, owner || undefined);
      setTable(data);
    } catch (err) {
      setTable(null);
      const message = webOnly ? feishuAuthError(err) : err instanceof Error ? err.message : String(err);
      setTableError(message);
      if (webOnly && message.includes('失效')) setSession({ loggedIn: false, authMode: 'web', error: message });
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
    if (!table || webOnly) return;
    setMutating(true);
    try {
      if (creating) {
        await feishuBridge.mutateRow(
          'create',
          tableUrl,
          { tableId: table.id, fields: buildPayloadFields() },
          true,
          tableRoot || undefined,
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
          tableRoot || undefined,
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
    if (!table || webOnly) return;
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
        tableRoot || undefined,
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
            通过飞书 CLI 授权后，可读写多维表格、电子表格与云文档
          </p>
        </div>
        <Button variant="outline" size="sm" onClick={() => void loadSession()} disabled={loadingSession || loginBusy}>
          <RefreshCw className={`h-3.5 w-3.5 ${loadingSession ? 'animate-spin' : ''}`} />
          刷新状态
        </Button>
      </div>

      <Card className="space-y-3 p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Badge tone={session.loggedIn ? 'success' : 'warning'}>
              {loadingSession ? '检查中…' : session.loggedIn ? (webOnly ? '网页会话已保存' : '已连接') : loginBusy ? '登录中' : '未登录'}
            </Badge>
            {session.loggedIn && !webOnly && <span className="text-sm font-medium">{session.userName ?? '飞书账号'} ({session.authMode})</span>}
            {session.cliInstalled && <Badge tone="neutral">lark-cli 已就绪</Badge>}
          </div>
          {session.loggedIn || webOnly ? (
            <Button variant="outline" size="sm" disabled={loadingSession || loadingTable || mutating || opening} onClick={() => setConfirmLogout(true)}>
              <LogOut className="h-3.5 w-3.5" />退出登录
            </Button>
          ) : (
            <Button variant="primary" size="sm" disabled={loginBusy || loadingSession} onClick={() => void startLogin('lark-cli')}>
              <QrCode className="h-3.5 w-3.5" />
              {session.cliInstalled === false ? '安装飞书 CLI 并扫码授权' : '飞书 CLI 扫码授权'}
            </Button>
          )}
        </div>
        {webOnly && session.loggedIn && (
          <p className="text-xs text-[var(--fg-muted)]">可只读查看多维表格、云文档和任务。修改记录或评论任务需要 API 授权。</p>
        )}
        {!loginBusy && !session.loggedIn && (
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--fg-muted)]">
            <span>{webOnly ? '请重新登录网页版，或退出后切换到 CLI。' : '首次授权请用手机飞书扫码，连接后可自动恢复。'}</span>
            <button type="button" className="inline-flex items-center gap-1 py-1 hover:text-[var(--fg)] hover:underline"
              onClick={() => void startLogin(offerBrowser || webOnly ? 'browser' : 'web')}>
              {offerBrowser ? '改用独立浏览器登录' : '使用网页登录'}<ExternalLink className="h-3 w-3" />
            </button>
          </div>
        )}
        {(authError || session.error) && <StateBanner kind="error" message={authError || session.error} />}
        {loginBusy && (
          <div className="space-y-3 rounded-lg border border-[var(--border)] bg-[var(--bg)] p-4 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div role="status" className="flex items-center gap-2">
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                {cancelling ? '正在取消登录…' : mode === 'self-built' ? '正在校验自建应用凭证…'
                  : progress.stage === 'browser' ? '请在独立浏览器中登录飞书并进入云文档首页。验证成功后会自动保存会话。'
                  : progress.stage === 'install' ? '正在安装飞书官方 CLI…'
                  : progress.stage === 'verify' ? '正在核验飞书个人会话…'
                  : progress.stage === 'setup' ? '首次登录，请确认绑定飞书官方 CLI 应用'
                  : progress.stage === 'authorize' ? '等待飞书个人账号授权…' : '正在准备飞书授权…'}
              </div>
              {progress.loginId && (
                <Button variant="outline" size="sm" disabled={cancelling} onClick={() => void cancelLogin()}>取消登录</Button>
              )}
            </div>
            {!cancelling && (progress.url || progress.qr) && (
              <div className="flex flex-wrap items-center gap-3">
                {progress.qr && <img src={progress.qr} alt="飞书扫码授权二维码" className="h-44 w-44 rounded-lg bg-white p-2" />}
                <div className="space-y-2">
                  <p>{mode === 'web' ? '请在系统浏览器确认授权，完成后返回此页。' : '请用手机飞书扫码确认。'}</p>
                  {progress.message && <StateBanner kind="error" message={progress.message} />}
                  {progress.url && (
                    <Button variant="ghost" size="sm" className="text-[var(--fg-muted)]" onClick={() => void reopenAuthorization()}>
                      <ExternalLink className="h-3.5 w-3.5" />{mode === 'web' ? '重新打开授权页' : '在浏览器打开本次授权'}
                    </Button>
                  )}
                </div>
              </div>
            )}
          </div>
        )}

        {!session.loggedIn && !webOnly && !loginBusy && (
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
                  disabled={loadingSession || !appId.trim() || !appSecret.trim()}
                  onClick={() => void startLogin('self-built')}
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
          <span className="text-sm font-medium">{webOnly ? '飞书网页资料' : '飞书多维表格 / 电子表格 / 文档读写'}</span>
        </div>

        <SourceWorkbench projectRoot={projectRoot} group={group} key={projectRoot} section="feishu" onOpen={(url, root) => void handleLoadTable(url, root)} />
        {group && tableRoot && <p className="text-xs text-[var(--fg-muted)]">当前链接所属仓库 · {folderLabel(tableRoot, group.folders)}</p>}

        <div className="flex gap-2">
          <input
            value={tableUrl}
            disabled={loadingTable || mutating}
            onChange={(e) => { setTableUrl(e.target.value); setTableRoot(projectRoot); setTable(null); }}
            placeholder="粘贴飞书多维表格 / 电子表格 / 云文档 URL…"
            className="h-8 flex-1 rounded-md border border-[var(--border)] bg-transparent px-2.5 text-xs"
          />
          <Button variant="primary" size="sm" disabled={loadingTable || opening || (webOnly && !session.loggedIn)} onClick={() => void handleLoadTable()}>
            {loadingTable ? '加载中…' : webOnly ? '读取资料' : '打开'}
          </Button>
          {webOnly && <Button size="sm" variant="outline" disabled={opening || !tableUrl.trim() || loadingTable || !session.loggedIn} onClick={() => void openWeb()}>
            <ExternalLink className="h-3.5 w-3.5" />{opening ? '请关闭网页后返回' : '在网页版查看'}
          </Button>}
        </div>

        {webOnly && session.loggedIn && !loadingTable && <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--fg-muted)]">
          <span>读取链接指定的表格视图。无法自动读取时，可粘贴有权复制的选区。</span>
          <PasteWebGrid onRead={grid => { setFilter(''); setLimit(100); setTableError(''); setTable(grid); }} />
        </div>}
        {tableError && <StateBanner kind="error" title="读取飞书数据失败" description={tableError} />}

        {table && (
          <div className="space-y-3 pt-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <span className="text-sm font-semibold">{table.title || table.id}</span>
                <Badge tone="neutral">{webOnly ? table.kind === 'web' ? '云文档' : '表格只读' : table.kind}</Badge>
                {table.kind !== 'web' && <span className="text-xs text-[var(--fg-muted)]">
                  {table.rows.length} 行 · {table.fields.length} 列
                </span>}
              </div>
              {!webOnly && (table.kind === 'bitable' || table.kind === 'sheets') && (
                <Button variant="outline" size="sm" onClick={startCreate} disabled={mutating}>
                  <Plus className="h-3.5 w-3.5" />
                  新增记录
                </Button>
              )}
            </div>

            {table.warnings?.map((warning, i) => <p key={i} className="text-xs text-[var(--fg-muted)]">{warning}</p>)}
            {webOnly && table.fields.length > 0 && <input aria-label="搜索表格内容" placeholder="搜索表格内容"
              className="h-8 w-full rounded-md border border-[var(--border)] bg-transparent px-2.5 text-xs"
              value={filter} onChange={e => { setFilter(e.target.value); setLimit(100); }} />}
            {!webOnly && (creating || editingRowId) && (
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
              <div className="max-h-96 overflow-auto rounded-md border border-[var(--border)]">
                <table className="w-full border-collapse text-left text-xs">
                  <thead className="sticky top-0 bg-[var(--surface)]">
                    <tr className="border-b border-[var(--border)] bg-[var(--surface)]/50">
                      {table.fields.map((f) => (
                        <th key={f.key} className="whitespace-nowrap px-2.5 py-2 font-medium">
                          {f.label}
                        </th>
                      ))}
                      {!webOnly && <th className="w-24 px-2.5 py-2 font-medium">操作</th>}
                    </tr>
                  </thead>
                  <tbody>
                    {(webOnly ? visibleRows.slice(0, limit) : table.rows).map((row) => (
                      <tr key={row.id} className="border-b border-[var(--border)] last:border-0">
                        {table.fields.map((f) => {
                          const text = displayValue(row.values[f.key]);
                          return (
                            <td key={f.key} className="max-w-[220px] truncate px-2.5 py-2" title={text}>
                              {text || '—'}
                            </td>
                          );
                        })}
                        {!webOnly && <td className="whitespace-nowrap px-2.5 py-2">
                          <div className="flex items-center gap-1">
                            <Button variant="outline" size="sm" onClick={() => startEdit(row)}>
                              编辑
                            </Button>
                            <Button variant="outline" size="sm" onClick={() => void handleDeleteRow(row)}>
                              <Trash2 className="h-3 w-3" />
                            </Button>
                          </div>
                        </td>}
                      </tr>
                    ))}
                  </tbody>
                </table>
                {webOnly && !visibleRows.length && <p className="p-4 text-center text-xs">{filter ? '没有匹配的记录' : '当前视图没有记录'}</p>}
                {webOnly && visibleRows.length > limit && <Button variant="ghost" className="w-full" onClick={() => setLimit(n => n + 100)}>加载更多</Button>}
              </div>
            )}
          </div>
        )}
      </Card>
      {session.loggedIn && !loadingSession && !loginBusy && (webOnly ? <FeishuWebTasksPanel onExpired={message => {
        setTable(null);
        setSession({ loggedIn: false, authMode: 'web', error: message });
      }} /> : <FeishuTasksPanel />)}
    
      <Dialog open={confirmLogout} onOpenChange={open => !loadingSession && setConfirmLogout(open)}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle>退出飞书登录？</DialogTitle>
            <DialogDescription>{session.authMode === 'oauth-qr' ? '将清除本机保存的飞书 OAuth 授权。' : webOnly ? '将清除本机保存的飞书网页会话。CLI 和其他浏览器中的账号保持不变。' :
              '将清除本机飞书连接。使用同一授权的 CLI 也会退出。'}</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" size="sm" disabled={loadingSession} onClick={() => setConfirmLogout(false)}>取消</Button>
            <Button variant="destructive" size="sm" disabled={loadingSession} onClick={() => void handleLogout()}>确认退出</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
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