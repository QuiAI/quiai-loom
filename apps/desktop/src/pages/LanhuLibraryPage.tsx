import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  BookOpen,
  CheckCheck,
  Clock,
  Copy,
  ExternalLink,
  FolderSync,
  Image as ImageIcon,
  KeyRound,
  Layers,
  Maximize2,
  Plus,
  RefreshCw,
  RotateCw,
  Search,
  Table2,
  Trash2,
  X,
} from 'lucide-react';
import { toast } from 'sonner';
import {
  sourcesBridge,
  type LanhuCachedPage,
  type LanhuCatalogAction,
  type LanhuCatalogState,
  type LanhuQueueState,
  type LanhuSchedule,
  type LibrarySourceEntry,
  type WorkspaceSourceItem,
} from '@/bridge/sources';
import { Badge, Button, Card, StateBanner } from '@/components/ui/primitives';
import { useAppStore } from '@/stores/useAppStore';

type UnifiedSource =
  | { key: string; scope: 'workspace'; item: WorkspaceSourceItem }
  | { key: string; scope: 'global'; entry: LibrarySourceEntry };

const SCHEDULE_PRESETS = [
  { label: '10 分钟', minutes: 10 },
  { label: '30 分钟', minutes: 30 },
  { label: '1 小时', minutes: 60 },
  { label: '4 小时', minutes: 240 },
];

function detectKind(url: string, explicit?: string): string {
  if (explicit && explicit !== 'custom') return explicit;
  if (/lanhuapp\.com/i.test(url)) return 'lanhu';
  if (/feishu\.cn|larksuite\.com/i.test(url)) return 'feishu-table';
  if (/mastergo\.com/i.test(url)) return 'mastergo';
  return explicit || 'custom';
}

function sourceUrl(s: UnifiedSource): string {
  return s.scope === 'workspace' ? s.item.url : s.entry.url;
}

function sourceTitle(s: UnifiedSource): string {
  return s.scope === 'workspace' ? s.item.label || s.item.alias : s.entry.label || s.entry.alias;
}

function sourceKind(s: UnifiedSource): string {
  return detectKind(sourceUrl(s), s.scope === 'workspace' ? s.item.kind : s.entry.kind);
}

export function LanhuLibraryPage() {
  const { projectRoot } = useAppStore();
  const [wsSources, setWsSources] = useState<WorkspaceSourceItem[]>([]);
  const [globalSources, setGlobalSources] = useState<LibrarySourceEntry[]>([]);
  const [loading, setLoading] = useState(false);

  const [kindFilter, setKindFilter] = useState<'all' | 'lanhu' | 'feishu' | 'other'>('all');
  const [sourceQuery, setSourceQuery] = useState('');
  const [selectedKey, setSelectedKey] = useState('');

  // Add source drawer
  const [showAdd, setShowAdd] = useState(false);
  const [newAlias, setNewAlias] = useState('');
  const [newLabel, setNewLabel] = useState('');
  const [newUrl, setNewUrl] = useState('');
  const [newKind, setNewKind] = useState<'lanhu' | 'feishu-table' | 'api-doc' | 'custom'>('lanhu');
  const [adding, setAdding] = useState(false);

  // Lanhu catalog & queue & schedule state
  const [catalog, setCatalog] = useState<LanhuCatalogState | null>(null);
  const [queue, setQueue] = useState<LanhuQueueState | null>(null);
  const [schedule, setSchedule] = useState<LanhuSchedule | null>(null);
  const [syncBlocked, setSyncBlocked] = useState<string | undefined>(undefined);
  const [catalogTab, setCatalogTab] = useState<'current' | 'history'>('current');
  const [pageQuery, setPageQuery] = useState('');
  const [checkedUrls, setCheckedUrls] = useState<string[]>([]);
  const [activePageUrl, setActivePageUrl] = useState('');
  const [previewPage, setPreviewPage] = useState<LanhuCachedPage | null>(null);
  const [docText, setDocText] = useState('');
  const [busyAction, setBusyAction] = useState<string | null>(null);

  // Schedule panel
  const [showSchedule, setShowSchedule] = useState(false);
  const [schedEnabled, setSchedEnabled] = useState(false);
  const [schedMinutes, setSchedMinutes] = useState(30);

  // Fullscreen lightbox
  const [lightboxSrc, setLightboxSrc] = useState<string | null>(null);

  const allSources = useMemo<UnifiedSource[]>(() => {
    const list: UnifiedSource[] = [
      ...wsSources.map((item) => ({ key: `ws:${item.alias}`, scope: 'workspace' as const, item })),
      ...globalSources.map((entry) => ({ key: `gl:${entry.id}`, scope: 'global' as const, entry })),
    ];
    return list;
  }, [globalSources, wsSources]);

  const filteredSources = useMemo(() => {
    const q = sourceQuery.trim().toLowerCase();
    return allSources.filter((s) => {
      const k = sourceKind(s);
      if (kindFilter === 'lanhu' && k !== 'lanhu') return false;
      if (kindFilter === 'feishu' && !k.includes('feishu')) return false;
      if (kindFilter === 'other' && (k === 'lanhu' || k.includes('feishu'))) return false;
      if (!q) return true;
      return `${sourceTitle(s)} ${sourceUrl(s)} ${k}`.toLowerCase().includes(q);
    });
  }, [allSources, kindFilter, sourceQuery]);

  const activeSource = allSources.find((s) => s.key === selectedKey) ?? null;
  const isLanhu = Boolean(activeSource && sourceKind(activeSource) === 'lanhu');

  const loadSources = useCallback(async () => {
    setLoading(true);
    try {
      const [ws, gl] = await Promise.all([
        projectRoot ? sourcesBridge.querySources(projectRoot) : Promise.resolve([]),
        sourcesBridge.listGlobalSources(),
      ]);
      setWsSources(ws);
      setGlobalSources(gl);
      const mergedKeys = [...ws.map((w) => `ws:${w.alias}`), ...gl.map((g) => `gl:${g.id}`)];
      if (mergedKeys.length > 0 && !mergedKeys.includes(selectedKey)) {
        // Prioritize first Lanhu source so user lands directly on Lanhu workbench
        const firstLanhuWs = ws.find((w) => detectKind(w.url, w.kind) === 'lanhu');
        const firstLanhuGl = gl.find((g) => detectKind(g.url, g.kind) === 'lanhu');
        setSelectedKey(firstLanhuWs ? `ws:${firstLanhuWs.alias}` : firstLanhuGl ? `gl:${firstLanhuGl.id}` : mergedKeys[0]);
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, [projectRoot, selectedKey]);

  useEffect(() => {
    void loadSources();
  }, [loadSources]);

  const runLanhuOp = useCallback(
    async (
      action: LanhuCatalogAction,
      opts?: { selectedUrls?: string[]; pageUrl?: string; schedule?: { enabled: boolean; minutes: number } },
      silent = false,
    ) => {
      if (!activeSource) return;
      if (!silent) setBusyAction(action);
      try {
        const res =
          activeSource.scope === 'global'
            ? await sourcesBridge.inspectGlobalLanhu(activeSource.entry, action, opts)
            : await sourcesBridge.manageLanhuCatalog(projectRoot, activeSource.item.alias, action, opts);

        if (res.catalog !== undefined) {
          setCatalog(res.catalog);
          if (action !== 'page' && res.catalog?.selectedUrls) {
            setCheckedUrls(res.catalog.selectedUrls);
          }
        }
        if (res.queue !== undefined) setQueue(res.queue);
        if (res.schedule !== undefined) {
          setSchedule(res.schedule);
          setSchedEnabled(res.schedule.enabled);
          setSchedMinutes(res.schedule.minutes || 30);
        }
        setSyncBlocked(res.syncBlocked);
        if (res.page) {
          setPreviewPage(res.page);
          setActivePageUrl(res.page.url);
        }
        if (res.compactText && action !== 'get') setDocText(res.compactText);

        if (!silent) {
          if (action === 'sync') toast.success('蓝湖目录已同步');
          else if (action === 'enqueue') toast.success('已加入蓝湖增量拉取队列');
          else if (action === 'enqueue-refresh') toast.success('已加入蓝湖强制刷新队列');
          else if (action === 'retry-failed') toast.success('已重新入队失败页面');
          else if (action === 'cancel') toast.success('已取消拉取队列');
          else if (action === 'schedule') toast.success('定时拉取计划已保存');
          else if (action === 'confirm-blank') toast.success('已标记为空白页');
        }
      } catch (err) {
        if (!silent) toast.error(err instanceof Error ? err.message : String(err));
      } finally {
        if (!silent) setBusyAction(null);
      }
    },
    [activeSource, projectRoot],
  );

  // Reset & load when switching source
  useEffect(() => {
    setCatalog(null);
    setQueue(null);
    setSchedule(null);
    setPreviewPage(null);
    setActivePageUrl('');
    setDocText('');
    setPageQuery('');
    setShowSchedule(false);
    if (activeSource && isLanhu) {
      void runLanhuOp('get');
    }
  }, [activeSource?.key, isLanhu]);

  // Poll queue progress smoothly while running
  useEffect(() => {
    if (!queue?.running || !activeSource || !isLanhu) return;
    const timer = window.setInterval(() => {
      void runLanhuOp('get', undefined, true);
    }, 3000);
    return () => window.clearInterval(timer);
  }, [queue?.running, activeSource, isLanhu, runLanhuOp]);

  const handleAddSource = async () => {
    if (!projectRoot) {
      toast.error('请先选择工作区再添加资料源');
      return;
    }
    const cleanUrl = newUrl.trim();
    const cleanAlias = newAlias.trim() || `src-${Date.now().toString(36)}`;
    if (!cleanUrl) {
      toast.error('请粘贴蓝湖或文档 URL');
      return;
    }
    setAdding(true);
    try {
      await sourcesBridge.saveSource(projectRoot, {
        alias: cleanAlias,
        label: newLabel.trim() || cleanAlias,
        url: cleanUrl,
        kind: detectKind(cleanUrl, newKind),
      });
      toast.success(`已添加资料源：${newLabel.trim() || cleanAlias}`);
      setNewAlias('');
      setNewLabel('');
      setNewUrl('');
      setShowAdd(false);
      await loadSources();
      setSelectedKey(`ws:${cleanAlias}`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setAdding(false);
    }
  };

  const handleRemoveSource = async (alias: string) => {
    if (!projectRoot) return;
    if (!window.confirm(`确认移除资料源「${alias}」？`)) return;
    try {
      await sourcesBridge.removeSource(projectRoot, alias);
      toast.success(`已移除资料源：${alias}`);
      await loadSources();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    }
  };

  const handleDocAction = async (action: 'read' | 'refresh' | 'start' | 'finish' | 'forget') => {
    if (!activeSource || activeSource.scope !== 'workspace') return;
    setBusyAction(action);
    try {
      const res = await sourcesBridge.inspectDocument(projectRoot, activeSource.item.alias, action);
      setDocText(res.compactText);
      toast.success(action === 'start' ? '已打开登录窗口，登录后点击「确认已登录」' : '操作已完成');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyAction(null);
    }
  };

  const rawPages = catalogTab === 'current' ? catalog?.pages ?? [] : catalog?.history ?? [];
  const filteredPages = useMemo(() => {
    const q = pageQuery.trim().toLowerCase();
    if (!q) return rawPages;
    return rawPages.filter((p) => `${p.title} ${p.url}`.toLowerCase().includes(q));
  }, [pageQuery, rawPages]);

  const syncedCount = useMemo(() => (catalog?.pages ?? []).filter((p) => Boolean(p.syncedAt)).length, [catalog]);
  const failedList = catalog?.failedPages ?? queue?.failedPages ?? [];

  const toggleCheck = (url: string) => {
    setCheckedUrls((prev) => (prev.includes(url) ? prev.filter((u) => u !== url) : [...prev, url]));
  };

  const selectAllVisible = () => setCheckedUrls(filteredPages.map((p) => p.url));
  const selectUnsynced = () => setCheckedUrls(filteredPages.filter((p) => !p.syncedAt || p.stale).map((p) => p.url));
  const clearSelection = () => setCheckedUrls([]);

  const copyText = async (text: string, msg: string) => {
    await navigator.clipboard.writeText(text);
    toast.success(msg);
  };

  return (
    <div className="flex h-full min-h-0 flex-col gap-3">
      {/* Top Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="text-lg font-semibold tracking-tight">资料库与蓝湖原型工作台</h1>
          <p className="text-xs text-[var(--fg-muted)]">
            高频蓝湖原型目录同步、定时自动拉取、高清截图预览与 AI 上下文一键复制
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button variant="primary" size="sm" onClick={() => setShowAdd((v) => !v)}>
            <Plus className="h-3.5 w-3.5" />
            添加资料源
          </Button>
          <Button variant="outline" size="sm" onClick={() => void loadSources()} disabled={loading}>
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            刷新
          </Button>
        </div>
      </div>

      {/* Collapsible Add Source Bar */}
      {showAdd && (
        <Card className="grid grid-cols-1 gap-2 p-3 sm:grid-cols-12">
          <select
            value={newKind}
            onChange={(e) => setNewKind(e.target.value as 'lanhu' | 'feishu-table' | 'api-doc' | 'custom')}
            className="h-8 rounded-md border border-[var(--border)] bg-[var(--bg)] px-2 text-xs sm:col-span-2"
          >
            <option value="lanhu">蓝湖原型</option>
            <option value="feishu-table">飞书文档/表</option>
            <option value="api-doc">API 文档</option>
            <option value="custom">其他文档</option>
          </select>
          <input
            value={newLabel}
            onChange={(e) => setNewLabel(e.target.value)}
            placeholder="显示名称（如 OA 审批原型）"
            className="h-8 rounded-md border border-[var(--border)] bg-[var(--bg)] px-2.5 text-xs sm:col-span-2"
          />
          <input
            value={newAlias}
            onChange={(e) => setNewAlias(e.target.value)}
            placeholder="别名（如 lanhu-oa）"
            className="h-8 rounded-md border border-[var(--border)] bg-[var(--bg)] px-2.5 text-xs sm:col-span-2"
          />
          <input
            value={newUrl}
            onChange={(e) => setNewUrl(e.target.value)}
            placeholder="粘贴蓝湖项目/原型链接或文档 URL…"
            className="h-8 rounded-md border border-[var(--border)] bg-[var(--bg)] px-2.5 text-xs sm:col-span-4"
          />
          <div className="flex items-center justify-end gap-1.5 sm:col-span-2">
            <Button variant="primary" size="sm" disabled={adding} onClick={() => void handleAddSource()}>
              保存
            </Button>
            <Button variant="ghost" size="sm" onClick={() => setShowAdd(false)}>
              取消
            </Button>
          </div>
        </Card>
      )}

      {/* Main 3-Pane Studio */}
      <div className="grid min-h-0 flex-1 grid-cols-1 gap-3 lg:grid-cols-12">
        {/* Pane 1: Sources Sidebar */}
        <Card className="flex min-h-[420px] flex-col gap-2 p-3 lg:col-span-3">
          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-[var(--fg-muted)]" />
            <input
              value={sourceQuery}
              onChange={(e) => setSourceQuery(e.target.value)}
              placeholder="搜索资料源…"
              className="h-8 w-full rounded-md border border-[var(--border)] bg-[var(--bg)] pl-8 pr-2 text-xs"
            />
          </div>
          <div className="flex flex-wrap gap-1">
            {(
              [
                ['all', '全部'],
                ['lanhu', '蓝湖'],
                ['feishu', '飞书'],
                ['other', '其他'],
              ] as const
            ).map(([k, label]) => (
              <button
                key={k}
                type="button"
                onClick={() => setKindFilter(k)}
                className={`rounded px-2 py-0.5 text-[11px] ${
                  kindFilter === k
                    ? 'bg-[var(--accent)] text-[var(--accent-fg)]'
                    : 'bg-[var(--surface)] text-[var(--fg-muted)] hover:text-[var(--fg)]'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          <div className="min-h-0 flex-1 space-y-1.5 overflow-auto pr-0.5">
            {filteredSources.length === 0 ? (
              <p className="py-8 text-center text-xs text-[var(--fg-muted)]">暂无资料源，点击右上角添加</p>
            ) : (
              filteredSources.map((s) => {
                const kind = sourceKind(s);
                const selected = s.key === selectedKey;
                return (
                  <div
                    key={s.key}
                    onClick={() => setSelectedKey(s.key)}
                    className={`flex cursor-pointer items-start justify-between gap-2 rounded-md border p-2 text-xs transition ${
                      selected
                        ? 'border-[var(--fg)] bg-[var(--surface)]'
                        : 'border-[var(--border)] hover:border-[var(--fg-muted)]'
                    }`}
                  >
                    <div className="flex min-w-0 items-start gap-2">
                      <span className="mt-0.5 text-[var(--fg-muted)]">
                        {kind === 'lanhu' ? (
                          <Layers className="h-3.5 w-3.5" />
                        ) : kind.includes('feishu') ? (
                          <Table2 className="h-3.5 w-3.5" />
                        ) : (
                          <BookOpen className="h-3.5 w-3.5" />
                        )}
                      </span>
                      <div className="min-w-0">
                        <div className="truncate font-medium">{sourceTitle(s)}</div>
                        <div className="mt-0.5 flex items-center gap-1 text-[10px] text-[var(--fg-muted)]">
                          <span>{s.scope === 'global' ? '全局库' : '当前项目'}</span>
                          <span>·</span>
                          <span className="truncate">{kind}</span>
                        </div>
                      </div>
                    </div>
                    {s.scope === 'workspace' && (
                      <button
                        type="button"
                        className="p-1 text-[var(--fg-muted)] hover:text-[var(--danger-fg)]"
                        onClick={(e) => {
                          e.stopPropagation();
                          void handleRemoveSource(s.item.alias);
                        }}
                        title="移除"
                      >
                        <Trash2 className="h-3 w-3" />
                      </button>
                    )}
                  </div>
                );
              })
            )}
          </div>
        </Card>

        {/* Pane 2: Lanhu Page Tree & Controls */}
        <Card className="flex min-h-[420px] flex-col gap-2.5 p-3 lg:col-span-4">
          {!activeSource ? (
            <StateBanner kind="empty" message="请在左侧选择蓝湖或文档资料源" />
          ) : (
            <>
              <div className="flex items-start justify-between gap-2 border-b border-[var(--border)] pb-2">
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5">
                    <span className="truncate text-sm font-semibold">{sourceTitle(activeSource)}</span>
                    {isLanhu && (
                      <Badge tone="ok">
                        {syncedCount}/{catalog?.pages.length ?? 0} 已缓存
                      </Badge>
                    )}
                  </div>
                  <button
                    type="button"
                    className="mt-0.5 inline-flex max-w-full items-center gap-1 truncate text-[11px] text-[var(--fg-muted)] hover:underline"
                    onClick={() => void sourcesBridge.openUrl(sourceUrl(activeSource))}
                  >
                    <span className="truncate">{sourceUrl(activeSource)}</span>
                    <ExternalLink className="h-3 w-3 shrink-0" />
                  </button>
                </div>
                {isLanhu && (
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => setShowSchedule((v) => !v)}
                    title="蓝湖定时自动拉取设置"
                  >
                    <Clock className="h-3.5 w-3.5" />
                    {schedule?.enabled ? `每${schedule.minutes}分` : '定时:关'}
                  </Button>
                )}
              </div>

              {/* Schedule Inline Popover */}
              {isLanhu && showSchedule && (
                <div className="space-y-2 rounded-md border border-[var(--border)] bg-[var(--surface)] p-2.5 text-xs">
                  <div className="flex items-center justify-between">
                    <span className="font-medium">蓝湖定时自动拉取</span>
                    <label className="inline-flex cursor-pointer items-center gap-1.5">
                      <input
                        type="checkbox"
                        checked={schedEnabled}
                        onChange={(e) => setSchedEnabled(e.target.checked)}
                      />
                      <span>{schedEnabled ? '开启' : '关闭'}</span>
                    </label>
                  </div>
                  {schedEnabled && (
                    <div className="flex flex-wrap items-center gap-1.5">
                      {SCHEDULE_PRESETS.map((p) => (
                        <button
                          key={p.minutes}
                          type="button"
                          onClick={() => setSchedMinutes(p.minutes)}
                          className={`rounded border px-2 py-0.5 text-[11px] ${
                            schedMinutes === p.minutes
                              ? 'border-[var(--fg)] bg-[var(--accent)] text-[var(--accent-fg)]'
                              : 'border-[var(--border)]'
                          }`}
                        >
                          {p.label}
                        </button>
                      ))}
                      <input
                        type="number"
                        min={10}
                        value={schedMinutes}
                        onChange={(e) => setSchedMinutes(Math.max(10, Number(e.target.value) || 10))}
                        className="h-6 w-16 rounded border border-[var(--border)] bg-[var(--bg)] px-1.5 text-[11px]"
                      />
                      <span className="text-[11px] text-[var(--fg-muted)]">分钟</span>
                    </div>
                  )}
                  <div className="flex justify-end gap-1.5">
                    <Button variant="ghost" size="sm" onClick={() => setShowSchedule(false)}>
                      取消
                    </Button>
                    <Button
                      variant="primary"
                      size="sm"
                      disabled={busyAction !== null}
                      onClick={() => {
                        void runLanhuOp('schedule', { schedule: { enabled: schedEnabled, minutes: schedMinutes } });
                        setShowSchedule(false);
                      }}
                    >
                      保存计划
                    </Button>
                  </div>
                </div>
              )}

              {/* Action Toolbar */}
              <div className="flex flex-wrap items-center gap-1.5">
                {isLanhu ? (
                  <>
                    <Button variant="primary" size="sm" disabled={busyAction !== null} onClick={() => void runLanhuOp('sync')}>
                      <FolderSync className="h-3.5 w-3.5" />
                      同步目录
                    </Button>
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={busyAction !== null || checkedUrls.length === 0}
                      onClick={() => void runLanhuOp('enqueue', { selectedUrls: checkedUrls })}
                    >
                      拉取 ({checkedUrls.length})
                    </Button>
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={busyAction !== null || checkedUrls.length === 0}
                      onClick={() => void runLanhuOp('enqueue-refresh', { selectedUrls: checkedUrls })}
                    >
                      <RotateCw className="h-3 w-3" />
                      强刷
                    </Button>
                  </>
                ) : (
                  <Button variant="primary" size="sm" disabled={busyAction !== null} onClick={() => void handleDocAction('refresh')}>
                    刷新正文
                  </Button>
                )}
                {activeSource.scope === 'workspace' && (
                  <>
                    <Button variant="outline" size="sm" disabled={busyAction !== null} onClick={() => void handleDocAction('start')}>
                      <KeyRound className="h-3 w-3" />
                      登录
                    </Button>
                    <Button variant="outline" size="sm" disabled={busyAction !== null} onClick={() => void handleDocAction('finish')}>
                      确认登录
                    </Button>
                  </>
                )}
              </div>

              {syncBlocked && (
                <div className="rounded border border-[var(--border)] bg-[var(--surface)] px-2.5 py-1.5 text-[11px] text-[var(--fg-muted)]">
                  当前处于只读本地模式（{syncBlocked}），如需拉新请在插件详情中恢复蓝湖同步。
                </div>
              )}

              {/* Queue Progress Bar */}
              {queue?.running && (
                <div className="space-y-1.5 rounded-md border border-[var(--border)] bg-[var(--surface)] p-2.5 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <span className="truncate font-medium">
                      拉取中 {queue.completed}/{queue.total}
                      {queue.currentTitle ? ` · ${queue.currentTitle}` : ''}
                    </span>
                    <Button variant="outline" size="sm" onClick={() => void runLanhuOp('cancel')}>
                      取消
                    </Button>
                  </div>
                  <div className="h-1.5 w-full overflow-hidden rounded bg-[var(--border)]">
                    <div
                      className="h-full bg-[var(--accent)] transition-all"
                      style={{ width: `${queue.total ? Math.round((queue.completed / queue.total) * 100) : 10}%` }}
                    />
                  </div>
                </div>
              )}

              {/* Failed Pages Banner */}
              {failedList.length > 0 && (
                <div className="flex items-center justify-between rounded-md border border-[var(--danger-border)] bg-[var(--danger-bg)] px-2.5 py-1.5 text-xs text-[var(--danger-fg)]">
                  <span className="inline-flex items-center gap-1.5">
                    <AlertTriangle className="h-3.5 w-3.5" />
                    {failedList.length} 个页面拉取失败
                  </span>
                  <Button variant="outline" size="sm" onClick={() => void runLanhuOp('retry-failed')}>
                    重试失败
                  </Button>
                </div>
              )}

              {/* Lanhu Directory List */}
              {isLanhu && (
                <>
                  <div className="flex flex-wrap items-center justify-between gap-1.5">
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => setCatalogTab('current')}
                        className={`rounded px-2 py-1 text-xs ${
                          catalogTab === 'current'
                            ? 'bg-[var(--accent)] text-[var(--accent-fg)]'
                            : 'bg-[var(--surface)] text-[var(--fg-muted)]'
                        }`}
                      >
                        当前 ({catalog?.pages.length ?? 0})
                      </button>
                      <button
                        type="button"
                        onClick={() => setCatalogTab('history')}
                        className={`rounded px-2 py-1 text-xs ${
                          catalogTab === 'history'
                            ? 'bg-[var(--accent)] text-[var(--accent-fg)]'
                            : 'bg-[var(--surface)] text-[var(--fg-muted)]'
                        }`}
                      >
                        历史 ({catalog?.history?.length ?? 0})
                      </button>
                    </div>
                    <div className="flex items-center gap-1 text-[11px]">
                      <button type="button" onClick={selectAllVisible} className="underline text-[var(--fg-muted)] hover:text-[var(--fg)]">
                        全选
                      </button>
                      <span>·</span>
                      <button type="button" onClick={selectUnsynced} className="underline text-[var(--fg-muted)] hover:text-[var(--fg)]">
                        仅未缓存
                      </button>
                      <span>·</span>
                      <button type="button" onClick={clearSelection} className="underline text-[var(--fg-muted)] hover:text-[var(--fg)]">
                        清空
                      </button>
                    </div>
                  </div>

                  <div className="relative">
                    <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-[var(--fg-muted)]" />
                    <input
                      value={pageQuery}
                      onChange={(e) => setPageQuery(e.target.value)}
                      placeholder="过滤蓝湖页面标题…"
                      className="h-8 w-full rounded-md border border-[var(--border)] bg-[var(--bg)] pl-8 pr-2 text-xs"
                    />
                  </div>

                  <div className="min-h-0 flex-1 space-y-1 overflow-auto pr-0.5">
                    {filteredPages.length === 0 ? (
                      <p className="py-8 text-center text-xs text-[var(--fg-muted)]">
                        {catalog ? '没有匹配的蓝湖页面' : '点击上方「同步目录」拉取蓝湖页面树'}
                      </p>
                    ) : (
                      filteredPages.map((p) => {
                        const isActive = p.url === activePageUrl;
                        return (
                          <div
                            key={p.url}
                            onClick={() => void runLanhuOp('page', { pageUrl: p.url })}
                            className={`flex cursor-pointer items-center justify-between gap-2 rounded-md border px-2 py-1.5 text-xs transition ${
                              isActive
                                ? 'border-[var(--fg)] bg-[var(--surface)]'
                                : 'border-transparent hover:border-[var(--border)] hover:bg-[var(--surface)]'
                            }`}
                          >
                            <div className="flex min-w-0 flex-1 items-center gap-2">
                              <input
                                type="checkbox"
                                checked={checkedUrls.includes(p.url)}
                                onClick={(e) => e.stopPropagation()}
                                onChange={() => toggleCheck(p.url)}
                              />
                              <span className="truncate font-medium">{p.title || p.url}</span>
                            </div>
                            <div className="flex shrink-0 items-center gap-1">
                              {p.blank && <Badge tone="warning">空白</Badge>}
                              {p.stale && <Badge tone="warning">待更新</Badge>}
                              {p.syncedAt && !p.stale && <CheckCheck className="h-3.5 w-3.5 text-[var(--ok-fg)]" />}
                            </div>
                          </div>
                        );
                      })
                    )}
                  </div>
                </>
              )}
            </>
          )}
        </Card>

        {/* Pane 3: High-Res Prototype Canvas & AI Context Preview */}
        <Card className="flex min-h-[420px] flex-col gap-3 p-4 lg:col-span-5">
          {previewPage ? (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border)] pb-2">
                <div className="min-w-0">
                  <div className="truncate text-sm font-semibold">{previewPage.title}</div>
                  <div className="text-[11px] text-[var(--fg-muted)]">
                    缓存于 {new Date(previewPage.at).toLocaleString()}
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  {previewPage.screenshotPath && (
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => void copyText(previewPage.screenshotPath!, '已复制截图本地路径')}
                    >
                      <Copy className="h-3 w-3" />
                      复制截图路径
                    </Button>
                  )}
                  {previewPage.body && (
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => void copyText(previewPage.body, '已复制原型正文（可直接贴给 AI）')}
                    >
                      <Copy className="h-3 w-3" />
                      复制正文
                    </Button>
                  )}
                  {previewPage.blank && !previewPage.blankConfirmedBy && (
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => void runLanhuOp('confirm-blank', { pageUrl: previewPage.url })}
                    >
                      确认空白页
                    </Button>
                  )}
                </div>
              </div>

              <div className="min-h-0 flex-1 space-y-3 overflow-auto pr-0.5">
                {previewPage.screenshot?.startsWith('data:image/') ? (
                  <div className="group relative overflow-hidden rounded-md border border-[var(--border)] bg-[var(--surface)]">
                    <img
                      src={previewPage.screenshot}
                      alt={previewPage.title || '蓝湖原型截图'}
                      className="max-h-[420px] w-full cursor-zoom-in object-contain"
                      onClick={() => setLightboxSrc(previewPage.screenshot!)}
                    />
                    <button
                      type="button"
                      onClick={() => setLightboxSrc(previewPage.screenshot!)}
                      className="absolute bottom-2 right-2 inline-flex items-center gap-1 rounded bg-black/75 px-2 py-1 text-[11px] text-white opacity-85 hover:opacity-100"
                    >
                      <Maximize2 className="h-3 w-3" />
                      放大查看
                    </button>
                  </div>
                ) : (
                  <div className="flex flex-col items-center justify-center rounded-md border border-dashed border-[var(--border)] py-8 text-xs text-[var(--fg-muted)]">
                    <ImageIcon className="mb-1.5 h-5 w-5" />
                    <span>当前页面暂无缓存截图，可勾选后点击「拉取」或「强刷」</span>
                  </div>
                )}

                {previewPage.body && (
                  <div className="space-y-1">
                    <div className="text-xs font-medium text-[var(--fg-muted)]">AI 紧凑上下文正文</div>
                    <pre className="max-h-72 overflow-auto whitespace-pre-wrap rounded-md border border-[var(--border)] bg-[var(--bg)] p-3 text-xs leading-relaxed">
                      {previewPage.body}
                    </pre>
                  </div>
                )}
              </div>
            </>
          ) : docText ? (
            <div className="min-h-0 flex-1 overflow-auto">
              <div className="mb-2 flex items-center justify-between">
                <span className="text-xs font-medium text-[var(--fg-muted)]">文档紧凑正文</span>
                <Button variant="outline" size="sm" onClick={() => void copyText(docText, '已复制正文')}>
                  <Copy className="h-3 w-3" />
                  复制
                </Button>
              </div>
              <pre className="whitespace-pre-wrap rounded-md border border-[var(--border)] bg-[var(--bg)] p-3 text-xs leading-relaxed">
                {docText}
              </pre>
            </div>
          ) : (
            <div className="flex flex-1 flex-col items-center justify-center text-center text-xs text-[var(--fg-muted)]">
              <Layers className="mb-2 h-6 w-6 opacity-60" />
              <div className="font-medium text-[var(--fg)]">蓝湖原型预览画布</div>
              <p className="mt-1 max-w-xs">
                点击中间目录树的任意蓝湖页面，即可在此查看高清原型截图、复制截图本地路径与 AI 正文。
              </p>
            </div>
          )}
        </Card>
      </div>

      {/* Fullscreen Lightbox */}
      {lightboxSrc && (
        <div
          className="fixed inset-0 z-[70] flex items-center justify-center bg-black/85 p-6"
          onClick={() => setLightboxSrc(null)}
        >
          <button
            type="button"
            className="absolute right-4 top-4 rounded-full bg-white/10 p-2 text-white hover:bg-white/20"
            onClick={() => setLightboxSrc(null)}
          >
            <X className="h-5 w-5" />
          </button>
          <img
            src={lightboxSrc}
            alt="蓝湖原型高清放大预览"
            className="max-h-[92vh] max-w-[94vw] rounded-lg shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          />
        </div>
      )}
    </div>
  );
}
