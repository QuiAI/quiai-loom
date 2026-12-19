import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertTriangle,
  BookOpen,
  CheckCheck,
  ChevronDown,
  ChevronRight,
  Clock,
  Copy,
  ExternalLink,
  Folder,
  FolderOpen,
  FolderSync,
  Image as ImageIcon,
  KeyRound,
  Layers,
  ListFilter,
  Maximize2,
  MoreHorizontal,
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
  type LanhuCatalogPage,
  type LanhuCatalogState,
  type LanhuQueueState,
  type LanhuSchedule,
  type LibrarySourceEntry,
  type WorkspaceSourceItem,
} from '@/bridge/sources';
import { Badge, Button, Card, StateBanner } from '@/components/ui/primitives';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { useAppStore } from '@/stores/useAppStore';

type UnifiedSource =
  | { key: string; scope: 'workspace'; item: WorkspaceSourceItem }
  | { key: string; scope: 'global'; entry: LibrarySourceEntry };

interface PageGroup {
  groupName: string;
  pages: Array<{ page: LanhuCatalogPage; leafTitle: string }>;
  syncedCount: number;
}

const SCHEDULE_PRESETS = [
  { label: '10 分钟', minutes: 10 },
  { label: '30 分钟', minutes: 30 },
  { label: '1 小时', minutes: 60 },
  { label: '4 小时', minutes: 240 },
];

function formatRelativeAge(ts?: number): string {
  if (!ts) return '未缓存';
  const diff = Date.now() - ts;
  if (diff < 60_000) return '刚刚';
  const mins = Math.floor(diff / 60_000);
  if (mins < 60) return `${mins}分钟前`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}小时前`;
  const days = Math.floor(hours / 24);
  return `${days}天前`;
}

function isOlderThan24h(ts?: number): boolean {
  return Boolean(ts && Date.now() - ts > 24 * 3_600_000);
}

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

/** Group flat "Module / Sub / PageName" Lanhu titles into collapsible folder groups. */
function buildPageGroups(pages: LanhuCatalogPage[]): PageGroup[] {
  const map = new Map<string, Array<{ page: LanhuCatalogPage; leafTitle: string }>>();
  for (const p of pages) {
    const raw = (p.title || p.url).trim();
    const parts = raw.split(/\s*\/\s*/).filter(Boolean);
    const groupName = parts.length > 1 ? parts.slice(0, -1).join(' / ') : '未分组页面';
    const leafTitle = parts.length > 1 ? parts[parts.length - 1] : raw;
    const arr = map.get(groupName) ?? [];
    arr.push({ page: p, leafTitle });
    map.set(groupName, arr);
  }
  return Array.from(map.entries()).map(([groupName, items]) => ({
    groupName,
    pages: items,
    syncedCount: items.filter((i) => Boolean(i.page.syncedAt)).length,
  }));
}

export function LanhuLibraryPage() {
  const { projectRoot } = useAppStore();
  const [wsSources, setWsSources] = useState<WorkspaceSourceItem[]>([]);
  const [globalSources, setGlobalSources] = useState<LibrarySourceEntry[]>([]);
  const [loading, setLoading] = useState(false);

  const [kindFilter, setKindFilter] = useState<'all' | 'lanhu' | 'feishu' | 'api-doc' | 'other'>('all');
  const [selectedKey, setSelectedKey] = useState('');
  const [showManageSources, setShowManageSources] = useState(false);
  const [sourceSearch, setSourceSearch] = useState('');

  // Add source modal/bar
  const [showAdd, setShowAdd] = useState(false);
  const [newAlias, setNewAlias] = useState('');
  const [newLabel, setNewLabel] = useState('');
  const [newUrl, setNewUrl] = useState('');
  const [newKind, setNewKind] = useState<'lanhu' | 'feishu-table' | 'api-doc' | 'custom'>('lanhu');
  const [adding, setAdding] = useState(false);

  // Lanhu catalog, tree & preview state
  const [catalog, setCatalog] = useState<LanhuCatalogState | null>(null);
  const [cacheWarning, setCacheWarning] = useState<string>();
  const [queue, setQueue] = useState<LanhuQueueState | null>(null);
  const [schedule, setSchedule] = useState<LanhuSchedule | null>(null);
  const [syncBlocked, setSyncBlocked] = useState<string | undefined>(undefined);
  const [catalogTab, setCatalogTab] = useState<'current' | 'history'>('current');
  const [pageQuery, setPageQuery] = useState('');
  const [onlyCached, setOnlyCached] = useState(false);
  const [checkedUrls, setCheckedUrls] = useState<string[]>([]);
  const [collapsedGroups, setCollapsedGroups] = useState<Record<string, boolean>>({});
  const [activePageUrl, setActivePageUrl] = useState('');
  const [previewPage, setPreviewPage] = useState<LanhuCachedPage | null>(null);
  const [docText, setDocText] = useState('');
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [refreshingPageUrl, setRefreshingPageUrl] = useState<string | null>(null);
  const docInFlightRef = useRef(false);
  const [previewTab, setPreviewTab] = useState<'both' | 'image' | 'text'>('both');

  // Popovers & Lightbox
  const [showSchedule, setShowSchedule] = useState(false);
  const [showMoreMenu, setShowMoreMenu] = useState(false);
  const [schedEnabled, setSchedEnabled] = useState(false);
  const [schedMinutes, setSchedMinutes] = useState(60);
  const [lightboxSrc, setLightboxSrc] = useState<string | null>(null);

  useEffect(() => {
    if (!lightboxSrc) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        setLightboxSrc(null);
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [lightboxSrc]);
  const [removeConfirmAlias, setRemoveConfirmAlias] = useState<string | null>(null);
  const [removing, setRemoving] = useState(false);

  const allSources = useMemo<UnifiedSource[]>(
    () => [
      ...wsSources.map((item) => ({ key: `ws:${item.alias}`, scope: 'workspace' as const, item })),
      ...globalSources.map((entry) => ({ key: `gl:${entry.id}`, scope: 'global' as const, entry })),
    ],
    [globalSources, wsSources],
  );

  const filteredSources = useMemo(() => {
    const q = sourceSearch.trim().toLowerCase();
    return allSources.filter((s) => {
      const k = sourceKind(s);
      if (kindFilter === 'lanhu' && k !== 'lanhu') return false;
      if (kindFilter === 'feishu' && !k.includes('feishu')) return false;
      if (kindFilter === 'api-doc' && k !== 'api-doc') return false;
      if (kindFilter === 'other' && (k === 'lanhu' || k.includes('feishu') || k === 'api-doc')) return false;
      if (!q) return true;
      return `${sourceTitle(s)} ${sourceUrl(s)} ${k}`.toLowerCase().includes(q);
    });
  }, [allSources, kindFilter, sourceSearch]);

  useEffect(() => {
    if (filteredSources.length === 0) {
      if (selectedKey !== '') setSelectedKey('');
      return;
    }
    if (!filteredSources.some((s) => s.key === selectedKey)) {
      setSelectedKey(filteredSources[0].key);
    }
  }, [filteredSources, selectedKey]);

  const activeSource = filteredSources.find((s) => s.key === selectedKey) ?? null;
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
      if (!activeSource) return null;
      if (!silent) setBusyAction(action);
      try {
        const res =
          activeSource.scope === 'global'
            ? await sourcesBridge.inspectGlobalLanhu(activeSource.entry, action, opts)
            : await sourcesBridge.manageLanhuCatalog(projectRoot, activeSource.item.alias, action, opts);

        const fullCatalog = action === 'get' || action === 'sync';
        if (fullCatalog) setCacheWarning(res.cacheWarning);
        if (res.catalog !== undefined) {
          setCatalog((prev) =>
            res.catalog
              ? {
                  ...res.catalog,
                  history: fullCatalog ? res.catalog.history : res.catalog.history ?? prev?.history,
                }
              : null,
          );
          if (action !== 'page' && res.catalog?.selectedUrls) {
            setCheckedUrls(res.catalog.selectedUrls);
          }
        }
        if (res.queue !== undefined) setQueue(res.queue);
        if (res.schedule !== undefined) {
          setSchedule(res.schedule);
          setSchedEnabled(res.schedule.enabled);
          setSchedMinutes(res.schedule.minutes || 60);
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
        return res;
      } catch (err) {
        if (!silent) toast.error(err instanceof Error ? err.message : String(err));
        return null;
      } finally {
        if (!silent) setBusyAction(null);
      }
    },
    [activeSource, projectRoot],
  );

  // Load catalog on source switch and auto-preview first cached page so canvas is never empty
  useEffect(() => {
    let cancelled = false;
    setCatalog(null);
    setCacheWarning(undefined);
    setQueue(null);
    setSchedule(null);
    setPreviewPage(null);
    setActivePageUrl('');
    setDocText('');
    setPageQuery('');
    setShowSchedule(false);
    setShowMoreMenu(false);

    if (activeSource && isLanhu) {
      void runLanhuOp('get').then((res) => {
        if (cancelled) return;
        const firstCached = res?.catalog?.pages?.find((p) => Boolean(p.syncedAt));
        if (firstCached) {
          void runLanhuOp('page', { pageUrl: firstCached.url }, true);
        }
      });
    } else if (activeSource && activeSource.scope === 'workspace' && !sourceKind(activeSource).includes('feishu')) {
      docInFlightRef.current = true;
      void sourcesBridge
        .inspectDocument(projectRoot, activeSource.item.alias, 'read')
        .then((res) => {
          if (!cancelled) setDocText(res.compactText);
        })
        .catch(() => undefined)
        .finally(() => {
          docInFlightRef.current = false;
        });
    }
    return () => {
      cancelled = true;
    };
  }, [activeSource?.key, isLanhu]);

  // Poll queue every 2.5s while running, and refresh active page once done
  useEffect(() => {
    if (!queue?.running || !activeSource || !isLanhu) return;
    const timer = window.setInterval(() => {
      void runLanhuOp('get', undefined, true).then((res) => {
        if (res && !res.queue?.running && activePageUrl) {
          void runLanhuOp('page', { pageUrl: activePageUrl }, true);
          setRefreshingPageUrl(null);
        }
      });
    }, 2500);
    return () => window.clearInterval(timer);
  }, [queue?.running, activeSource, isLanhu, activePageUrl, runLanhuOp]);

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

  const handleRemoveSource = (alias: string) => {
    if (!projectRoot) return;
    setRemoveConfirmAlias(alias);
  };

  const confirmRemoveSource = async () => {
    if (!projectRoot || !removeConfirmAlias || removing) return;
    setRemoving(true);
    try {
      await sourcesBridge.removeSource(projectRoot, removeConfirmAlias);
      toast.success(`已移除资料源：${removeConfirmAlias}`);
      setRemoveConfirmAlias(null);
      await loadSources();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setRemoving(false);
    }
  };

  const handleDocAction = async (action: 'read' | 'refresh' | 'start' | 'finish' | 'forget') => {
    if (!activeSource || activeSource.scope !== 'workspace') return;
    if (docInFlightRef.current) {
      toast.info('上一条读取仍在进行中，请稍候…');
      return;
    }
    docInFlightRef.current = true;
    setBusyAction(action);
    setShowMoreMenu(false);
    try {
      const res = await sourcesBridge.inspectDocument(projectRoot, activeSource.item.alias, action);
      setDocText(res.compactText);
      toast.success(action === 'start' ? '已打开登录窗口，登录后在「更多」中点「确认登录」' : '操作已完成');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      docInFlightRef.current = false;
      setBusyAction(null);
    }
  };

  const rawPages = catalogTab === 'current' ? catalog?.pages ?? [] : catalog?.history ?? [];
  const filteredPages = useMemo(() => {
    const q = pageQuery.trim().toLowerCase();
    return rawPages.filter((p) => {
      if (onlyCached && !p.syncedAt) return false;
      if (!q) return true;
      return `${p.title} ${p.url}`.toLowerCase().includes(q);
    });
  }, [onlyCached, pageQuery, rawPages]);

  const pageGroups = useMemo(() => buildPageGroups(filteredPages), [filteredPages]);
  const syncedCount = useMemo(() => (catalog?.pages ?? []).filter((p) => Boolean(p.syncedAt)).length, [catalog]);
  const failedList = catalog?.failedPages ?? queue?.failedPages ?? [];

  const handleRefreshSinglePage = async (url: string) => {
    setRefreshingPageUrl(url);
    try {
      const res = await runLanhuOp('enqueue-refresh', { selectedUrls: [url] });
      if (!res?.queue?.running) {
        await runLanhuOp('page', { pageUrl: url }, true);
        setRefreshingPageUrl(null);
      }
      // If queue is running, the 2.5s queue poller will refresh activePageUrl and clear refreshingPageUrl on completion.
    } catch {
      setRefreshingPageUrl(null);
    }
  };

  const toggleUrl = (url: string) => {
    setCheckedUrls((prev) => (prev.includes(url) ? prev.filter((u) => u !== url) : [...prev, url]));
  };

  const toggleGroupSelection = (group: PageGroup) => {
    const urls = group.pages.map((i) => i.page.url);
    const allChecked = urls.every((u) => checkedUrls.includes(u));
    if (allChecked) {
      setCheckedUrls((prev) => prev.filter((u) => !urls.includes(u)));
    } else {
      setCheckedUrls((prev) => Array.from(new Set([...prev, ...urls])));
    }
  };

  const copyText = async (text: string, msg: string) => {
    await navigator.clipboard.writeText(text);
    toast.success(msg);
  };

  return (
    <div className="flex h-full min-h-0 flex-col gap-3">
      {/* Compact Single-Row Source Switcher & Actions Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border)] pb-3">
        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
          <div className="inline-flex shrink-0 items-center rounded-md border border-[var(--border)] bg-[var(--surface)] p-0.5 text-xs">
            {(
              [
                ['all', '全部'],
                ['lanhu', '蓝湖'],
                ['feishu', '飞书'],
                ['api-doc', '接口文档'],
                ['other', '其他'],
              ] as const
            ).map(([k, label]) => (
              <button
                key={k}
                type="button"
                onClick={() => setKindFilter(k)}
                className={`whitespace-nowrap rounded px-2 py-1 text-xs transition ${
                  kindFilter === k
                    ? 'bg-[var(--accent)] text-[var(--accent-fg)]'
                    : 'text-[var(--fg-muted)] hover:text-[var(--fg)]'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          <Select value={selectedKey} onValueChange={setSelectedKey}>
            <SelectTrigger className="min-w-[220px] max-w-[360px] flex-1 font-medium">
              <SelectValue placeholder="暂无资料源…" />
            </SelectTrigger>
            <SelectContent>
              {filteredSources.map((s) => (
                <SelectItem key={s.key} value={s.key}>
                  [{sourceKind(s) === 'lanhu' ? '蓝湖' : sourceKind(s) === 'api-doc' ? '接口文档' : sourceKind(s).includes('feishu') ? '飞书' : sourceKind(s)}] {sourceTitle(s)}
                  {s.scope === 'global' ? ' (全局)' : ''}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        <div className="flex shrink-0 flex-wrap items-center gap-1.5">
          {isLanhu && (
            <>
              <Button
                variant="primary"
                size="sm"
                className="whitespace-nowrap"
                disabled={busyAction !== null}
                onClick={() => void runLanhuOp('sync')}
              >
                <FolderSync className="h-3.5 w-3.5 shrink-0" />
                同步目录
              </Button>
              <Button
                variant="outline"
                size="sm"
                className="whitespace-nowrap"
                disabled={busyAction !== null || checkedUrls.length === 0}
                onClick={() => void runLanhuOp('enqueue', { selectedUrls: checkedUrls })}
              >
                拉取 ({checkedUrls.length})
              </Button>
              <Popover open={showSchedule} onOpenChange={setShowSchedule}>
                <PopoverTrigger asChild>
                  <Button variant="outline" size="sm" className="whitespace-nowrap">
                    <Clock className="h-3.5 w-3.5 shrink-0" />
                    {schedule?.enabled ? `每 ${schedule.minutes} 分` : '定时: 关'}
                  </Button>
                </PopoverTrigger>
                <PopoverContent className="space-y-3">
                  <div className="flex items-center justify-between">
                    <span className="font-semibold">蓝湖定时自动拉取</span>
                    <label className="inline-flex cursor-pointer items-center gap-1.5">
                      <input type="checkbox" checked={schedEnabled} onChange={(e) => setSchedEnabled(e.target.checked)} />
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
                          className={`whitespace-nowrap rounded border px-2 py-0.5 text-[11px] ${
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
                      <span className="text-[var(--fg-muted)]">分钟</span>
                    </div>
                  )}
                  <div className="flex justify-end gap-1.5">
                    <Button variant="ghost" size="sm" onClick={() => setShowSchedule(false)}>取消</Button>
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
                </PopoverContent>
              </Popover>
            </>
          )}

          <div className="relative">
            <Button
              variant="outline"
              size="sm"
              className="whitespace-nowrap"
              onClick={() => {
                setShowMoreMenu((v) => !v);
                setShowSchedule(false);
              }}
              title="更多操作"
            >
              <MoreHorizontal className="h-3.5 w-3.5" />
            </Button>
            {showMoreMenu && (
              <div className="absolute right-0 top-9 z-40 w-44 rounded-md border border-[var(--border)] bg-[var(--surface-elevated)] p-1 text-xs shadow-lg">
                {isLanhu && (
                  <button
                    type="button"
                    disabled={busyAction !== null || checkedUrls.length === 0}
                    onClick={() => {
                      setShowMoreMenu(false);
                      void runLanhuOp('enqueue-refresh', { selectedUrls: checkedUrls });
                    }}
                    className="flex w-full items-center gap-2 rounded px-2.5 py-1.5 text-left hover:bg-[var(--surface)] disabled:opacity-40"
                  >
                    <RotateCw className="h-3.5 w-3.5" />
                    强制刷新已勾页面
                  </button>
                )}
                {activeSource && activeSource.scope === 'workspace' && (
                  <>
                    <button
                      type="button"
                      onClick={() => void handleDocAction('start')}
                      className="flex w-full items-center gap-2 rounded px-2.5 py-1.5 text-left hover:bg-[var(--surface)]"
                    >
                      <KeyRound className="h-3.5 w-3.5" />
                      打开登录窗口
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleDocAction('finish')}
                      className="flex w-full items-center gap-2 rounded px-2.5 py-1.5 text-left hover:bg-[var(--surface)]"
                    >
                      <CheckCheck className="h-3.5 w-3.5" />
                      确认已完成登录
                    </button>
                  </>
                )}
                {activeSource && (
                  <button
                    type="button"
                    onClick={() => {
                      setShowMoreMenu(false);
                      void sourcesBridge.openUrl(sourceUrl(activeSource));
                    }}
                    className="flex w-full items-center gap-2 rounded px-2.5 py-1.5 text-left hover:bg-[var(--surface)]"
                  >
                    <ExternalLink className="h-3.5 w-3.5" />
                    浏览器打开原链接
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    setShowMoreMenu(false);
                    setShowManageSources((v) => !v);
                  }}
                  className="flex w-full items-center gap-2 rounded px-2.5 py-1.5 text-left hover:bg-[var(--surface)]"
                >
                  <ListFilter className="h-3.5 w-3.5" />
                  管理全部资料源 ({allSources.length})
                </button>
                {activeSource && activeSource.scope === 'workspace' && (
                  <button
                    type="button"
                    onClick={() => {
                      setShowMoreMenu(false);
                      void handleRemoveSource(activeSource.item.alias);
                    }}
                    className="flex w-full items-center gap-2 rounded px-2.5 py-1.5 text-left text-[var(--danger-fg)] hover:bg-[var(--danger-bg)]"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    移除当前资料源
                  </button>
                )}
              </div>
            )}
          </div>

          <Button
            variant="outline"
            size="sm"
            className="whitespace-nowrap"
            onClick={() => setShowAdd((v) => !v)}
          >
            <Plus className="h-3.5 w-3.5 shrink-0" />
            添加
          </Button>
          <Button variant="outline" size="sm" onClick={() => void loadSources()} disabled={loading} title="刷新资料源">
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
          </Button>
        </div>
      </div>

      {/* Collapsible Add Source Panel */}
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
            placeholder="显示名称（如 协同平台-IM）"
            className="h-8 rounded-md border border-[var(--border)] bg-[var(--bg)] px-2.5 text-xs sm:col-span-2"
          />
          <input
            value={newAlias}
            onChange={(e) => setNewAlias(e.target.value)}
            placeholder="别名（可选）"
            className="h-8 rounded-md border border-[var(--border)] bg-[var(--bg)] px-2.5 text-xs sm:col-span-2"
          />
          <input
            value={newUrl}
            onChange={(e) => setNewUrl(e.target.value)}
            placeholder="粘贴蓝湖项目链接或文档 URL…"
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

      {/* Optional Manage All Sources Drawer */}
      {showManageSources && (
        <Card className="space-y-2 p-3">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold">全部资料源管理 ({allSources.length})</span>
            <div className="flex items-center gap-2">
              <input
                value={sourceSearch}
                onChange={(e) => setSourceSearch(e.target.value)}
                placeholder="筛选资料源…"
                className="h-7 w-44 rounded border border-[var(--border)] bg-[var(--bg)] px-2 text-xs"
              />
              <Button variant="ghost" size="sm" onClick={() => setShowManageSources(false)}>
                <X className="h-3.5 w-3.5" />
              </Button>
            </div>
          </div>
          <div className="grid max-h-44 grid-cols-1 gap-1.5 overflow-auto sm:grid-cols-2 lg:grid-cols-3">
            {filteredSources.map((s) => {
              const kind = sourceKind(s);
              return (
                <div
                  key={s.key}
                  onClick={() => {
                    setSelectedKey(s.key);
                    setShowManageSources(false);
                  }}
                  className={`flex cursor-pointer items-center justify-between gap-2 rounded border px-2.5 py-1.5 text-xs ${
                    s.key === selectedKey ? 'border-[var(--fg)] bg-[var(--surface)]' : 'border-[var(--border)]'
                  }`}
                >
                  <div className="flex min-w-0 items-center gap-1.5">
                    {kind === 'lanhu' ? (
                      <Layers className="h-3.5 w-3.5 shrink-0 text-[var(--fg-muted)]" />
                    ) : kind.includes('feishu') ? (
                      <Table2 className="h-3.5 w-3.5 shrink-0 text-[var(--fg-muted)]" />
                    ) : (
                      <BookOpen className="h-3.5 w-3.5 shrink-0 text-[var(--fg-muted)]" />
                    )}
                    <span className="truncate font-medium">{sourceTitle(s)}</span>
                  </div>
                  {s.scope === 'workspace' && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        void handleRemoveSource(s.item.alias);
                      }}
                      className="text-[var(--fg-muted)] hover:text-[var(--danger-fg)]"
                    >
                      <Trash2 className="h-3 w-3" />
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        </Card>
      )}

      {/* Spacious 2-Pane Focus Workbench */}
      {!activeSource ? (
        <StateBanner kind="empty" message="暂无选中的资料源，请点击右上角「添加」绑定蓝湖或文档链接。" />
      ) : isLanhu ? (
        <div className="flex min-h-0 flex-1 gap-3">
          {/* Left Pane (Fixed 350px): Collapsible Grouped Directory Tree */}
          <Card className="flex w-[350px] shrink-0 flex-col gap-2.5 p-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => setCatalogTab('current')}
                  className={`whitespace-nowrap rounded px-2 py-1 text-xs font-medium ${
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
                  className={`whitespace-nowrap rounded px-2 py-1 text-xs font-medium ${
                    catalogTab === 'history'
                      ? 'bg-[var(--accent)] text-[var(--accent-fg)]'
                      : 'bg-[var(--surface)] text-[var(--fg-muted)]'
                  }`}
                >
                  已下线缓存 ({catalog?.history?.length ?? 0})
                </button>
              </div>
              <label className="inline-flex cursor-pointer items-center gap-1 text-[11px] text-[var(--fg-muted)]">
                <input type="checkbox" checked={onlyCached} onChange={(e) => setOnlyCached(e.target.checked)} />
                <span>仅已缓存</span>
              </label>
            </div>

            <div className="relative">
              <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-[var(--fg-muted)]" />
              <input
                value={pageQuery}
                onChange={(e) => setPageQuery(e.target.value)}
                placeholder="搜索页面名或分组…"
                className="h-8 w-full rounded-md border border-[var(--border)] bg-[var(--bg)] pl-8 pr-2 text-xs"
              />
            </div>

            <div className="flex items-center justify-between gap-2 text-[11px] text-[var(--fg-muted)]">
              <span
                className={`truncate ${isOlderThan24h(catalog?.updatedAt) ? 'text-amber-600 dark:text-amber-400 font-medium' : ''}`}
                title={catalog?.updatedAt ? `目录上次同步：${new Date(catalog.updatedAt).toLocaleString()}` : '尚未同步目录'}
              >
                目录同步于：{catalog?.updatedAt ? formatRelativeAge(catalog.updatedAt) : '未同步'} · 缓存 {syncedCount}/{catalog?.pages.length ?? 0}
              </span>
              {catalogTab === 'current' && (
              <div className="flex shrink-0 items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setCheckedUrls(filteredPages.map((p) => p.url))}
                  className="hover:text-[var(--fg)] underline"
                >
                  全选
                </button>
                <button
                  type="button"
                  onClick={() => setCheckedUrls(filteredPages.filter((p) => !p.syncedAt || p.stale).map((p) => p.url))}
                  className="hover:text-[var(--fg)] underline"
                >
                  未缓存
                </button>
                <button
                  type="button"
                  onClick={() => setCheckedUrls([])}
                  className="hover:text-[var(--fg)] underline"
                >
                  清空
                </button>
              </div>
              )}
            </div>

            {queue?.running && (
              <div className="space-y-1.5 rounded-md border border-[var(--border)] bg-[var(--surface)] p-2 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <span className="truncate font-medium">
                    拉取 {queue.completed}/{queue.total}
                    {queue.currentTitle ? ` · ${queue.currentTitle}` : ''}
                  </span>
                  <button
                    type="button"
                    onClick={() => void runLanhuOp('cancel')}
                    className="shrink-0 text-[11px] text-[var(--danger-fg)] hover:underline"
                  >
                    取消
                  </button>
                </div>
                <div className="h-1.5 w-full overflow-hidden rounded bg-[var(--border)]">
                  <div
                    className="h-full bg-[var(--accent)] transition-all"
                    style={{ width: `${queue.total ? Math.round((queue.completed / queue.total) * 100) : 10}%` }}
                  />
                </div>
              </div>
            )}

            {failedList.length > 0 && (
              <div className="flex items-center justify-between rounded border border-[var(--danger-border)] bg-[var(--danger-bg)] px-2.5 py-1.5 text-xs text-[var(--danger-fg)]">
                <span className="inline-flex items-center gap-1">
                  <AlertTriangle className="h-3.5 w-3.5" />
                  {failedList.length} 页失败
                </span>
                <button type="button" onClick={() => void runLanhuOp('retry-failed')} className="underline">
                  重试
                </button>
              </div>
            )}

            {syncBlocked && (
              <div className="rounded border border-[var(--border)] bg-[var(--surface)] px-2 py-1 text-[11px] text-[var(--fg-muted)]">
                只读模式（{syncBlocked}）
              </div>
            )}

            {cacheWarning && <StateBanner kind="error" message={cacheWarning} />}
            {catalogTab === 'history' && (
              <div className="rounded-lg border border-amber-500/30 bg-amber-500/8 px-2.5 py-2 text-[11px] leading-relaxed text-amber-700 dark:text-amber-300">
                以下页面在最新一次蓝湖目录同步中已移除或改链，仅保留本地旧缓存供对照，不可再次拉取。
              </div>
            )}

            {/* Collapsible Folder Tree */}
            <div className="min-h-0 flex-1 space-y-1.5 overflow-auto pr-0.5">
              {pageGroups.length === 0 ? (
                <p className="py-10 text-center text-xs text-[var(--fg-muted)]">
                  {catalog ? '没有匹配的页面' : '点击右上角「同步目录」拉取蓝湖页面'}
                </p>
              ) : (
                pageGroups.map((group) => {
                  const collapsed = Boolean(collapsedGroups[group.groupName]);
                  const allGroupChecked = group.pages.every((i) => checkedUrls.includes(i.page.url));
                  return (
                    <div key={group.groupName} className="rounded-md border border-[var(--border)]/70">
                      <div
                        className="flex cursor-pointer items-center justify-between gap-1.5 bg-[var(--surface)] px-2 py-1.5 text-xs"
                        onClick={() =>
                          setCollapsedGroups((prev) => ({ ...prev, [group.groupName]: !prev[group.groupName] }))
                        }
                      >
                        <div className="flex min-w-0 flex-1 items-center gap-1.5">
                          {catalogTab === 'current' && (
                            <input
                              type="checkbox"
                              checked={allGroupChecked}
                              onClick={(e) => e.stopPropagation()}
                              onChange={() => toggleGroupSelection(group)}
                            />
                          )}
                          {collapsed ? (
                            <ChevronRight className="h-3.5 w-3.5 shrink-0 text-[var(--fg-muted)]" />
                          ) : (
                            <ChevronDown className="h-3.5 w-3.5 shrink-0 text-[var(--fg-muted)]" />
                          )}
                          {collapsed ? (
                            <Folder className="h-3.5 w-3.5 shrink-0 text-[var(--fg-muted)]" />
                          ) : (
                            <FolderOpen className="h-3.5 w-3.5 shrink-0 text-[var(--fg-muted)]" />
                          )}
                          <span className="truncate font-medium" title={group.groupName}>
                            {group.groupName}
                          </span>
                        </div>
                        <span className="shrink-0 text-[10px] text-[var(--fg-muted)]">
                          {group.syncedCount}/{group.pages.length}
                        </span>
                      </div>

                      {!collapsed && (
                        <div className="divide-y divide-[var(--border)]/40">
                          {group.pages.map(({ page: p, leafTitle }) => {
                            const isActive = p.url === activePageUrl;
                            return (
                              <div
                                key={p.url}
                                onClick={() => void runLanhuOp('page', { pageUrl: p.url })}
                                className={`flex cursor-pointer items-center justify-between gap-2 px-2.5 py-1.5 pl-7 text-xs transition ${
                                  isActive
                                    ? 'bg-[var(--accent)]/10 font-semibold text-[var(--fg)]'
                                    : 'hover:bg-[var(--surface)]'
                                }`}
                              >
                                <div className="flex min-w-0 flex-1 items-center gap-2">
                                  {catalogTab === 'current' && (
                                    <input
                                      type="checkbox"
                                      checked={checkedUrls.includes(p.url)}
                                      onClick={(e) => e.stopPropagation()}
                                      onChange={() => toggleUrl(p.url)}
                                    />
                                  )}
                                  <span className="truncate" title={p.title}>
                                    {leafTitle}
                                  </span>
                                </div>
                                <div className="flex shrink-0 items-center gap-1">
                                  {p.blank && <Badge tone="warning">空白</Badge>}
                                  {p.stale ? (
                                    <span className="text-[10px] font-medium text-amber-600 dark:text-amber-400">待更新</span>
                                  ) : p.syncedAt ? (
                                    <span
                                      className={`text-[10px] tabular-nums ${
                                        isOlderThan24h(p.syncedAt)
                                          ? 'text-amber-600 dark:text-amber-400'
                                          : 'text-[var(--ok-fg)]'
                                      }`}
                                      title={`缓存于 ${new Date(p.syncedAt).toLocaleString()}`}
                                    >
                                      {formatRelativeAge(p.syncedAt)}
                                    </span>
                                  ) : (
                                    <span className="text-[10px] text-[var(--fg-muted)]/60">未缓存</span>
                                  )}
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  );
                })
              )}
            </div>
          </Card>

          {/* Right Pane (Flex-1, ~65% Width): Spacious Prototype Canvas */}
          <Card className="flex min-w-0 flex-1 flex-col gap-3 p-4">
            {previewPage ? (
              <>
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border)] pb-2.5">
                  <div className="min-w-0">
                    <div className="truncate text-sm font-semibold" title={previewPage.title}>
                      {previewPage.title}
                    </div>
                    <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[11px] text-[var(--fg-muted)]">
                      <Badge tone={isOlderThan24h(previewPage.at) ? 'warning' : 'ok'}>
                        {formatRelativeAge(previewPage.at)}更新
                      </Badge>
                      <span>{new Date(previewPage.at).toLocaleString()}</span>
                    </div>
                  </div>
                  <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                    <div className="inline-flex rounded border border-[var(--border)] p-0.5 text-[11px]">
                      {(
                        [
                          ['both', '图文'],
                          ['image', '仅看图'],
                          ['text', '仅正文'],
                        ] as const
                      ).map(([mode, lbl]) => (
                        <button
                          key={mode}
                          type="button"
                          onClick={() => setPreviewTab(mode)}
                          className={`whitespace-nowrap rounded px-2 py-0.5 ${
                            previewTab === mode
                              ? 'bg-[var(--accent)] text-[var(--accent-fg)]'
                              : 'text-[var(--fg-muted)]'
                          }`}
                        >
                          {lbl}
                        </button>
                      ))}
                    </div>
                    {catalogTab === 'current' && (
                      <Button
                        variant="primary"
                        size="sm"
                        className="whitespace-nowrap"
                        disabled={busyAction !== null || refreshingPageUrl === previewPage.url}
                        onClick={() => void handleRefreshSinglePage(previewPage.url)}
                        title="只强制重新拉取当前这一页的最新截图和正文"
                      >
                        <RotateCw
                          className={`h-3 w-3 ${refreshingPageUrl === previewPage.url ? 'animate-spin' : ''}`}
                        />
                        {refreshingPageUrl === previewPage.url ? '拉取中…' : '刷新此页'}
                      </Button>
                    )}
                    {previewPage.screenshotPath && (
                      <Button
                        variant="outline"
                        size="sm"
                        className="whitespace-nowrap"
                        onClick={() => void copyText(previewPage.screenshotPath!, '已复制截图本地路径')}
                      >
                        <Copy className="h-3 w-3" />
                        复制图路径
                      </Button>
                    )}
                    {previewPage.body && (
                      <Button
                        variant="outline"
                        size="sm"
                        className="whitespace-nowrap"
                        onClick={() => void copyText(previewPage.body, '已复制 AI 正文')}
                      >
                        <Copy className="h-3 w-3" />
                        复制正文
                      </Button>
                    )}
                    {previewPage.blank && !previewPage.blankConfirmedBy && (
                      <Button
                        variant="outline"
                        size="sm"
                        className="whitespace-nowrap"
                        onClick={() => void runLanhuOp('confirm-blank', { pageUrl: previewPage.url })}
                      >
                        确认空白
                      </Button>
                    )}
                  </div>
                </div>

                <div className="min-h-0 flex-1 space-y-3 overflow-auto pr-0.5">
                  {previewTab !== 'text' && (
                    previewPage.screenshot?.startsWith('data:image/') ? (
                      <div className="group relative overflow-hidden rounded-md border border-[var(--border)] bg-[var(--surface)]">
                        <img
                          src={previewPage.screenshot}
                          alt={previewPage.title || '蓝湖原型截图'}
                          className={`w-full cursor-zoom-in object-contain ${previewTab === 'image' ? 'max-h-[76vh]' : 'max-h-[480px]'}`}
                          onClick={() => setLightboxSrc(previewPage.screenshot!)}
                        />
                        <button
                          type="button"
                          onClick={() => setLightboxSrc(previewPage.screenshot!)}
                          className="absolute bottom-2.5 right-2.5 inline-flex items-center gap-1 rounded bg-black/75 px-2.5 py-1 text-xs text-white opacity-90 hover:opacity-100"
                        >
                          <Maximize2 className="h-3.5 w-3.5" />
                          全屏放大
                        </button>
                      </div>
                    ) : (
                      <div className="flex flex-col items-center justify-center rounded-md border border-dashed border-[var(--border)] py-12 text-xs text-[var(--fg-muted)]">
                        <ImageIcon className="mb-1.5 h-6 w-6 opacity-60" />
                        <span>此页尚未缓存截图，勾选后点上方「拉取」即可获取高清图</span>
                      </div>
                    )
                  )}

                  {previewTab !== 'image' && previewPage.body && (
                    <div className="space-y-1.5">
                      <div className="text-xs font-medium text-[var(--fg-muted)]">AI 紧凑正文</div>
                      <pre className="overflow-auto whitespace-pre-wrap rounded-md border border-[var(--border)] bg-[var(--bg)] p-3 text-xs leading-relaxed">
                        {previewPage.body}
                      </pre>
                    </div>
                  )}
                </div>
              </>
            ) : (
              <div className="flex flex-1 flex-col items-center justify-center text-center text-xs text-[var(--fg-muted)]">
                <Layers className="mb-2 h-7 w-7 opacity-50" />
                <div className="text-sm font-medium text-[var(--fg)]">蓝湖原型画布</div>
                <p className="mt-1 max-w-sm">点击左侧分组目录中的任意页面即可预览高清原型图与 AI 紧凑正文。</p>
              </div>
            )}
          </Card>
        </div>
      ) : (
        /* Non-Lanhu Document Full-Width Reader */
        <Card className="flex min-h-0 flex-1 flex-col gap-3 p-4">
          <div className="flex items-center justify-between border-b border-[var(--border)] pb-2">
            <div>
              <div className="text-sm font-semibold">{sourceTitle(activeSource)}</div>
              <div className="text-xs text-[var(--fg-muted)]">{sourceUrl(activeSource)}</div>
            </div>
            <div className="flex items-center gap-2">
              {sourceKind(activeSource).includes('feishu') && (
                <Link to="/feishu">
                  <Button variant="outline" size="sm">
                    <Table2 className="h-3.5 w-3.5" />
                    在飞书页读写表格
                  </Button>
                </Link>
              )}
              {activeSource.scope === 'workspace' && (
                <Button variant="primary" size="sm" disabled={busyAction !== null} onClick={() => void handleDocAction('refresh')}>
                  <RefreshCw className={`h-3.5 w-3.5 ${busyAction === 'refresh' ? 'animate-spin' : ''}`} />
                  {busyAction === 'refresh' ? '拉取中…' : '刷新正文'}
                </Button>
              )}
              {docText && (
                <Button variant="outline" size="sm" onClick={() => void copyText(docText, '已复制正文')}>
                  <Copy className="h-3.5 w-3.5" />
                  复制正文
                </Button>
              )}
            </div>
          </div>
          {docText ? (
            <pre className="min-h-0 flex-1 overflow-auto whitespace-pre-wrap rounded-md border border-[var(--border)] bg-[var(--bg)] p-3 text-xs leading-relaxed">
              {docText}
            </pre>
          ) : (
            <div className="flex flex-1 items-center justify-center text-xs text-[var(--fg-muted)]">
              点击右上角「刷新正文」拉取文档内容
            </div>
          )}
        </Card>
      )}

            {/* Confirm Remove Source Dialog */}
      <Dialog open={Boolean(removeConfirmAlias)} onOpenChange={(next) => !next && !removing && setRemoveConfirmAlias(null)}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle>确认移除资料源</DialogTitle>
            <DialogDescription>
              将从当前工作区移除资料源「{removeConfirmAlias}」，本地已生成的对话记录不受影响。
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" size="sm" disabled={removing} onClick={() => setRemoveConfirmAlias(null)}>
              取消
            </Button>
            <Button variant="destructive" size="sm" disabled={removing} onClick={() => void confirmRemoveSource()}>
              {removing ? '移除中…' : '确认移除'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Fullscreen Lightbox */}
      {lightboxSrc && (
        <div
          className="fixed inset-0 z-[70] flex items-center justify-center bg-black/85 p-6"
          onClick={() => setLightboxSrc(null)}
        >
          <button
            type="button"
            className="absolute right-4 top-4 flex items-center gap-1.5 rounded-full bg-white/10 px-3 py-1.5 text-xs text-white hover:bg-white/20"
            onClick={() => setLightboxSrc(null)}
            title="按 Esc 关闭预览"
          >
            <span className="font-mono text-[10px] opacity-80">ESC</span>
            <X className="h-4 w-4" />
          </button>
          <img
            src={lightboxSrc}
            alt="蓝湖原型高清放大"
            className="max-h-[92vh] max-w-[94vw] rounded-lg shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          />
        </div>
      )}
    </div>
  );
}
