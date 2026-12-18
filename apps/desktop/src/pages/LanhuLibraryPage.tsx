import { useCallback, useEffect, useState } from 'react';
import {
  Copy,
  ExternalLink,
  FolderSync,
  Image as ImageIcon,
  KeyRound,
  Plus,
  RefreshCw,
  Trash2,
} from 'lucide-react';
import { toast } from 'sonner';
import {
  sourcesBridge,
  type LanhuCachedPage,
  type LanhuCatalogState,
  type LanhuQueueState,
  type WorkspaceSourceItem,
} from '@/bridge/sources';
import { Badge, Button, Card, StateBanner } from '@/components/ui/primitives';
import { useAppStore } from '@/stores/useAppStore';

export function LanhuLibraryPage() {
  const { projectRoot } = useAppStore();
  const [sources, setSources] = useState<WorkspaceSourceItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [selectedAlias, setSelectedAlias] = useState<string>('');

  const [newAlias, setNewAlias] = useState('');
  const [newUrl, setNewUrl] = useState('');
  const [adding, setAdding] = useState(false);

  const [catalog, setCatalog] = useState<LanhuCatalogState | null>(null);
  const [queue, setQueue] = useState<LanhuQueueState | null>(null);
  const [catalogTab, setCatalogTab] = useState<'current' | 'history'>('current');
  const [checkedUrls, setCheckedUrls] = useState<string[]>([]);
  const [previewPage, setPreviewPage] = useState<LanhuCachedPage | null>(null);
  const [docText, setDocText] = useState('');
  const [busyAction, setBusyAction] = useState<string | null>(null);

  const loadSources = useCallback(async () => {
    if (!projectRoot) {
      setSources([]);
      return;
    }
    setLoading(true);
    try {
      const list = await sourcesBridge.querySources(projectRoot);
      setSources(list);
      if (list.length > 0 && !list.some((s) => s.alias === selectedAlias)) {
        setSelectedAlias(list[0].alias);
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, [projectRoot, selectedAlias]);

  useEffect(() => {
    void loadSources();
  }, [loadSources]);

  const activeSource = sources.find((s) => s.alias === selectedAlias) ?? null;
  const isLanhu = Boolean(activeSource && (/lanhuapp\.com/i.test(activeSource.url) || activeSource.kind === 'lanhu'));

  const runCatalogAction = useCallback(
    async (
      action: 'get' | 'sync' | 'select' | 'enqueue' | 'enqueue-refresh' | 'retry-failed' | 'cancel' | 'page',
      opts?: { selectedUrls?: string[]; pageUrl?: string },
    ) => {
      if (!projectRoot || !selectedAlias) return;
      setBusyAction(action);
      try {
        const res = await sourcesBridge.manageLanhuCatalog(projectRoot, selectedAlias, action, opts);
        if (res.catalog !== undefined) {
          setCatalog(res.catalog);
          setCheckedUrls(res.catalog?.selectedUrls ?? []);
        }
        if (res.queue !== undefined) setQueue(res.queue);
        if (res.page) setPreviewPage(res.page);
        if (res.compactText) setDocText(res.compactText);
        if (action === 'sync') toast.success('已同步蓝湖目录');
        if (action === 'enqueue' || action === 'enqueue-refresh') toast.success('已加入蓝湖拉取队列');
        if (action === 'cancel') toast.success('已取消拉取队列');
      } catch (err) {
        toast.error(err instanceof Error ? err.message : String(err));
      } finally {
        setBusyAction(null);
      }
    },
    [projectRoot, selectedAlias],
  );

  useEffect(() => {
    setCatalog(null);
    setQueue(null);
    setPreviewPage(null);
    setDocText('');
    if (activeSource && isLanhu) {
      void runCatalogAction('get');
    }
  }, [activeSource?.alias, isLanhu, runCatalogAction]);

  const handleAddSource = async () => {
    if (!projectRoot) return;
    if (!newAlias.trim() || !newUrl.trim()) {
      toast.error('请填写资料别名与 URL');
      return;
    }
    setAdding(true);
    try {
      await sourcesBridge.saveSource(projectRoot, { alias: newAlias.trim(), url: newUrl.trim() });
      toast.success(`已添加资料源：${newAlias.trim()}`);
      setNewAlias('');
      setNewUrl('');
      await loadSources();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setAdding(false);
    }
  };

  const handleRemoveSource = async (alias: string) => {
    if (!projectRoot) return;
    try {
      await sourcesBridge.removeSource(projectRoot, alias);
      toast.success(`已移除资料源：${alias}`);
      await loadSources();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    }
  };

  const handleDocAction = async (action: 'read' | 'refresh' | 'start' | 'finish' | 'forget') => {
    if (!projectRoot || !selectedAlias) return;
    setBusyAction(action);
    try {
      const res = await sourcesBridge.inspectDocument(projectRoot, selectedAlias, action);
      setDocText(res.compactText);
      toast.success(action === 'start' ? '已打开登录窗口，完成后点击「确认已登录」' : '操作完成');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyAction(null);
    }
  };

  const toggleCheck = (url: string) => {
    setCheckedUrls((prev) => (prev.includes(url) ? prev.filter((u) => u !== url) : [...prev, url]));
  };

  const copyPath = async (p: string) => {
    await navigator.clipboard.writeText(p);
    toast.success('已复制截图本地路径');
  };

  if (!projectRoot) {
    return (
      <StateBanner
        kind="empty"
        title="未选择工作区"
        description="请先在左侧选择工作区，再管理蓝湖目录、原型截图与工作区资料源。"
      />
    );
  }

  const displayPages = catalogTab === 'current' ? catalog?.pages ?? [] : catalog?.history ?? [];

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="text-lg font-semibold tracking-tight">资料库 · 蓝湖目录与原型截图</h1>
          <p className="text-xs text-[var(--fg-muted)]">
            同步蓝湖当前/历史目录，按页缓存正文与高清原型截图供 AI 直接读取
          </p>
        </div>
        <Button variant="outline" size="sm" onClick={() => void loadSources()} disabled={loading}>
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
          刷新
        </Button>
      </div>

      <Card className="flex flex-wrap items-center gap-2 p-3">
        <input
          value={newAlias}
          onChange={(e) => setNewAlias(e.target.value)}
          placeholder="资料别名（如 lanhu-oa）"
          className="h-8 w-40 rounded-md border border-[var(--border)] bg-transparent px-2.5 text-xs"
        />
        <input
          value={newUrl}
          onChange={(e) => setNewUrl(e.target.value)}
          placeholder="粘贴蓝湖原型 / 飞书文档 / 技术文档 URL…"
          className="h-8 flex-1 min-w-[220px] rounded-md border border-[var(--border)] bg-transparent px-2.5 text-xs"
        />
        <Button variant="primary" size="sm" disabled={adding} onClick={() => void handleAddSource()}>
          <Plus className="h-3.5 w-3.5" />
          添加资料源
        </Button>
      </Card>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        <Card className="space-y-2 p-3 lg:col-span-4">
          <div className="text-xs font-medium text-[var(--fg-muted)]">
            工作区资料源 ({sources.length})
          </div>
          {sources.length === 0 ? (
            <p className="py-4 text-center text-xs text-[var(--fg-muted)]">暂无资料源</p>
          ) : (
            <div className="space-y-1.5">
              {sources.map((s) => (
                <div
                  key={s.alias}
                  className={`flex cursor-pointer items-center justify-between rounded-md border px-2.5 py-2 text-xs ${
                    s.alias === selectedAlias
                      ? 'border-[var(--fg)] bg-[var(--surface)]'
                      : 'border-[var(--border)]'
                  }`}
                  onClick={() => setSelectedAlias(s.alias)}
                >
                  <div className="min-w-0">
                    <div className="truncate font-medium">{s.label || s.alias}</div>
                    <div className="truncate text-[11px] text-[var(--fg-muted)]">{s.url}</div>
                  </div>
                  <button
                    type="button"
                    className="ml-2 p-1 text-[var(--fg-muted)] hover:text-[var(--fg)]"
                    onClick={(e) => {
                      e.stopPropagation();
                      void handleRemoveSource(s.alias);
                    }}
                    title="移除"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </Card>

        <Card className="space-y-3 p-4 lg:col-span-8">
          {!activeSource ? (
            <StateBanner kind="empty" title="选择左侧资料源" description="点击资料源查看蓝湖历史目录与截图预览。" />
          ) : (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border)] pb-2">
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="truncate text-sm font-semibold">{activeSource.label || activeSource.alias}</span>
                    {isLanhu && <Badge tone="neutral">蓝湖目录</Badge>}
                  </div>
                  <button
                    type="button"
                    className="inline-flex items-center gap-1 text-[11px] text-[var(--fg-muted)] hover:underline"
                    onClick={() => void sourcesBridge.openUrl(activeSource.url)}
                  >
                    {activeSource.url} <ExternalLink className="h-3 w-3" />
                  </button>
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  <Button variant="outline" size="sm" disabled={busyAction !== null} onClick={() => void handleDocAction('start')}>
                    <KeyRound className="h-3.5 w-3.5" />
                    登录
                  </Button>
                  <Button variant="outline" size="sm" disabled={busyAction !== null} onClick={() => void handleDocAction('finish')}>
                    确认已登录
                  </Button>
                  {isLanhu ? (
                    <>
                      <Button variant="primary" size="sm" disabled={busyAction !== null} onClick={() => void runCatalogAction('sync')}>
                        <FolderSync className="h-3.5 w-3.5" />
                        同步目录
                      </Button>
                      <Button
                        variant="outline"
                        size="sm"
                        disabled={busyAction !== null || checkedUrls.length === 0}
                        onClick={() => void runCatalogAction('enqueue', { selectedUrls: checkedUrls })}
                      >
                        拉取勾选 ({checkedUrls.length})
                      </Button>
                    </>
                  ) : (
                    <Button variant="primary" size="sm" disabled={busyAction !== null} onClick={() => void handleDocAction('refresh')}>
                      刷新正文
                    </Button>
                  )}
                </div>
              </div>

              {queue?.running && (
                <div className="flex items-center justify-between rounded-md bg-[var(--surface)] px-3 py-2 text-xs">
                  <span>
                    队列拉取中：{queue.completed}/{queue.total}
                    {queue.currentTitle ? ` · ${queue.currentTitle}` : ''}
                  </span>
                  <Button variant="outline" size="sm" onClick={() => void runCatalogAction('cancel')}>
                    取消
                  </Button>
                </div>
              )}

              {isLanhu && catalog && (
                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2 text-xs">
                      <Button
                        variant={catalogTab === 'current' ? 'primary' : 'outline'}
                        size="sm"
                        onClick={() => setCatalogTab('current')}
                      >
                        当前目录 ({catalog.pages.length})
                      </Button>
                      <Button
                        variant={catalogTab === 'history' ? 'primary' : 'outline'}
                        size="sm"
                        onClick={() => setCatalogTab('history')}
                      >
                        历史目录 ({catalog.history?.length ?? 0})
                      </Button>
                    </div>
                    {(catalog.failedPages?.length ?? 0) > 0 && (
                      <Button variant="outline" size="sm" onClick={() => void runCatalogAction('retry-failed')}>
                        重试失败 ({catalog.failedPages?.length})
                      </Button>
                    )}
                  </div>

                  <div className="max-h-56 space-y-1 overflow-auto rounded-md border border-[var(--border)] p-2">
                    {displayPages.length === 0 ? (
                      <p className="py-3 text-center text-xs text-[var(--fg-muted)]">
                        暂无页面，请先点击「同步目录」
                      </p>
                    ) : (
                      displayPages.map((p) => (
                        <div
                          key={p.url}
                          className="flex items-center justify-between gap-2 rounded px-2 py-1 text-xs hover:bg-[var(--surface)]/60"
                        >
                          <label className="flex min-w-0 flex-1 items-center gap-2">
                            <input
                              type="checkbox"
                              checked={checkedUrls.includes(p.url)}
                              onChange={() => toggleCheck(p.url)}
                            />
                            <span className="truncate">{p.title || p.url}</span>
                            {p.syncedAt && <Badge tone="success">已缓存</Badge>}
                            {p.stale && <Badge tone="warning">待更新</Badge>}
                          </label>
                          <Button
                            variant="outline"
                            size="sm"
                            disabled={busyAction !== null}
                            onClick={() => void runCatalogAction('page', { pageUrl: p.url })}
                          >
                            <ImageIcon className="h-3 w-3" />
                            预览
                          </Button>
                        </div>
                      ))
                    )}
                  </div>
                </div>
              )}

              {previewPage && (
                <div className="space-y-2 rounded-md border border-[var(--border)] p-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs font-semibold">{previewPage.title}</span>
                    {previewPage.screenshotPath && (
                      <Button variant="outline" size="sm" onClick={() => void copyPath(previewPage.screenshotPath!)}>
                        <Copy className="h-3 w-3" />
                        复制截图路径
                      </Button>
                    )}
                  </div>
                  {previewPage.screenshot?.startsWith('data:image/') && (
                    <img
                      src={previewPage.screenshot}
                      alt={previewPage.title || '蓝湖原型截图'}
                      className="max-h-[420px] w-full rounded border border-[var(--border)] object-contain bg-[var(--surface)]/30"
                    />
                  )}
                  {previewPage.body && (
                    <pre className="max-h-60 overflow-auto whitespace-pre-wrap rounded bg-[var(--surface)]/50 p-2.5 text-xs">
                      {previewPage.body}
                    </pre>
                  )}
                </div>
              )}

              {!previewPage && docText && (
                <pre className="max-h-72 overflow-auto whitespace-pre-wrap rounded-md border border-[var(--border)] p-3 text-xs">
                  {docText}
                </pre>
              )}
            </>
          )}
        </Card>
      </div>
    </div>
  );
}
