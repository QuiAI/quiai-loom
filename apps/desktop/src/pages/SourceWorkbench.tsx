import type { SourceWorkspace } from '@/components/SourceScope';
import { readWorkspace } from '@/lib/workspaceReads';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { sourceSection, sectionLabels, sourceKinds, type SourceSection } from '@/lib/sourceSections';
import {
  AlertTriangle,
  BookOpen,
  ChevronDown,
  ChevronRight,
  Clock,
  Copy,
  ExternalLink,
  Folder,
  FolderOpen,
  FolderSync,
  Image as ImageIcon,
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
} from '@/bridge/sources';
import { Badge, Button, Card, StateBanner } from '@/components/ui/primitives';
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

import { SourceLoginBar, sourceMessage, sourceOrigin, type UnifiedSource } from '@/components/SourceLoginBar';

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

function sourceUrl(s: UnifiedSource): string {
  return s.scope === 'workspace' ? s.item.url : s.entry.url;
}

type NamedSource = UnifiedSource & { title: string };

function nameSources(sources: UnifiedSource[]): NamedSource[] {
  const labels = sources.map(source => {
    const item = source.scope === 'workspace' ? source.item : source.entry;
    return item.label || item.alias;
  });
  // Reserve literal titles such as “接口（1）” before numbering duplicates.
  const reserved = new Set<string>();
  const next = new Map<string, number>();
  for (const label of labels) {
    if (reserved.has(label)) next.set(label, 1);
    reserved.add(label);
  }
  return sources.map((source, index) => {
    const label = labels[index];
    let n = next.get(label);
    if (n === undefined) return { ...source, title: label };
    let title: string;
    do { title = label + '（' + n++ + '）'; } while (reserved.has(title));
    next.set(label, n);
    return { ...source, title };
  });
}

function sourceKind(s: UnifiedSource): SourceSection {
  return sourceSection(s.scope === 'workspace' ? s.item : s.entry);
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

const sourceKey = (root: string, alias: string) => JSON.stringify([root, alias]);

export function SourceWorkbench({ section, onOpen, projectRoot: targetRoot, workspace }: {
  workspace?: SourceWorkspace;
  projectRoot: string;
  section: SourceSection;
  onOpen?: (url: string, root: string) => void;
}) {
  const [sources, setSources] = useState<UnifiedSource[]>([]);
  const [canSave, setCanSave] = useState(false);
  const currentRead = useRef<AbortController | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');

  const [selectedKey, setSelectedKey] = useState('');
  const [showManageSources, setShowManageSources] = useState(false);
  const [sourceSearch, setSourceSearch] = useState('');

  // Add source modal/bar
  const [showAdd, setShowAdd] = useState(false);
  const [newAlias, setNewAlias] = useState('');
  const [newLabel, setNewLabel] = useState('');
  const [newUrl, setNewUrl] = useState('');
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
  const [contentError, setContentError] = useState('');
  const [readAt, setReadAt] = useState<number>();
  const generation = useRef(0);
  const docRequest = useRef(0);
  const pageRequest = useRef(0);
  const catalogRequest = useRef(0);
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
  const [removeTarget, setRemoveTarget] = useState<NamedSource | null>(null);
  const [removing, setRemoving] = useState(false);

  const allSources = useMemo(() => nameSources(sources.filter(s => sourceKind(s) === section)), [sources, section]);

  const filteredSources = useMemo(() => {
    const q = sourceSearch.trim().toLowerCase();
    return allSources.filter(s => `${s.title} ${sourceUrl(s)}`.toLowerCase().includes(q));
  }, [allSources, sourceSearch]);

  const activeSource = allSources.find(s => s.key === selectedKey) ?? allSources[0] ?? null;
  const isLanhu = Boolean(activeSource && sourceKind(activeSource) === 'lanhu');

  const loadSources = useCallback(async () => {
    currentRead.current?.abort();
    const controller = new AbortController();
    currentRead.current = controller;
    setLoading(true);
    setCanSave(false);
    if (!workspace && !targetRoot) {
      try {
        const entries = await sourcesBridge.listGlobalSources();
        if (controller.signal.aborted) return;
        setSources(entries.map(entry => ({ key: 'gl:' + entry.id, scope: 'global', entry })));
        setLoadError('');
        setCanSave(true);
      } catch (error) {
        if (controller.signal.aborted) return;
        setSources([]);
        setLoadError(sourceMessage(error));
      }
    } else {
      // Only the primary registry accepts new links. Legacy entries retain their
      // original owner for reads, sessions, schedules and confirmed removals.
      const roots = [targetRoot, ...(workspace?.legacyRoots ?? [])];
      const rows = await readWorkspace(roots, root => sourcesBridge.querySources(root), controller.signal);
      if (controller.signal.aborted) return;
      setSources(rows.flatMap(row => row.data ? row.data.map(item => ({
        scope: 'workspace' as const, key: sourceKey(row.root, item.alias), root: row.root, item,
      })) : []));
      const writable = !!targetRoot.trim() && 'data' in rows[0];
      setCanSave(writable);
      setLoadError(!writable ? '无法读取工作区资料，请刷新后再添加链接。'
        : rows.some(row => 'error' in row) ? '部分旧资料源未能加载，请刷新重试。' : '');
    }
    setLoading(false);
  }, [targetRoot, workspace]);

  useEffect(() => {
    void loadSources();
    return () => currentRead.current?.abort();
  }, [loadSources]);

  const runLanhuOp = useCallback(
    async (
      action: LanhuCatalogAction,
      opts?: { selectedUrls?: string[]; pageUrl?: string; schedule?: { enabled: boolean; minutes: number } },
      silent = false,
    ) => {
      if (!activeSource) return null;
      const current = generation.current;
      const pageId = action === 'page' ? ++pageRequest.current : null;
      const catalogId = action === 'page' ? null : ++catalogRequest.current;
      const stale = () => current !== generation.current || (catalogId !== null && catalogId !== catalogRequest.current) || (pageId !== null && pageId !== pageRequest.current);
      if (!silent) {
        setBusyAction(action);
        setContentError('');
      }
      try {
        const res =
          activeSource.scope === 'global'
            ? await sourcesBridge.inspectGlobalLanhu(activeSource.entry, action, opts)
            : await sourcesBridge.manageLanhuCatalog(activeSource.root, activeSource.item.alias, action, opts);

        if (stale()) return null;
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
          if (!silent && action !== 'page' && res.catalog?.selectedUrls) {
            setCheckedUrls(res.catalog.selectedUrls);
          }
        }
        if (res.queue !== undefined) setQueue(res.queue);
        if (res.schedule !== undefined) {
          setSchedule(res.schedule);

        }
        if (action === 'get' || res.syncBlocked) setSyncBlocked(res.syncBlocked);
        if (action === 'page' && !res.page) {
          setActivePageUrl(opts?.pageUrl ?? '');
          setPreviewPage(null);
          setContentError('尚无此页缓存，请勾选页面后拉取。');
        }
        if (res.page) {
          setPreviewPage(res.page);
          setActivePageUrl(res.page.url);
        }

        if (!silent) {
          if (action === 'sync') toast.success('蓝湖目录已同步');
          else if (action === 'enqueue') toast.success('已加入蓝湖增量拉取队列');
          else if (action === 'enqueue-refresh') toast.success('已加入蓝湖强制刷新队列');
          else if (action === 'retry-failed') toast.success('已重新入队失败页面');
          else if (action === 'cancel') toast.success('已取消拉取队列');
          else if (action === 'schedule') {
            if (!res.schedule) throw new Error('后台未确认定时拉取计划，请刷新后重试。');
            if (res.schedule.paused) toast.warning('计划已保存，工作区调度处于暂停状态。');
            else toast.success(res.schedule.enabled ? '定时拉取已开启' : '定时拉取已关闭');
          }
          else if (action === 'confirm-blank') toast.success('已标记为空白页');
        }
        return res;
      } catch (err) {
        if (!stale()) setContentError(sourceMessage(err));
        return null;
      } finally {
        if (!silent && current === generation.current) setBusyAction(null);
      }
    },
    [activeSource],
  );

  const clearDocument = useCallback(() => {
    docRequest.current++;
    if (!isLanhu) setBusyAction(null);
    setDocText('');
    setReadAt(undefined);
    setContentError('');
  }, [isLanhu]);

  const readDocument = useCallback(async (action: 'read' | 'refresh') => {
    if (!activeSource || section === 'feishu' || isLanhu) return;
    const id = ++docRequest.current;
    setBusyAction(action);
    setContentError('');
    try {
      const result = activeSource.scope === 'workspace'
        ? await sourcesBridge.inspectDocument(activeSource.root, activeSource.item.alias, action)
        : await sourcesBridge.inspectGlobalDocument(activeSource.entry, action);
      if (id !== docRequest.current) return;
      if (!result.compactText.trim()) throw new Error('未收到文档正文，请检查链接和访问权限。');
      setDocText(result.compactText);
      setReadAt(Date.now());
    } catch (err) {
      if (id === docRequest.current) setContentError(sourceMessage(err));
    } finally {
      if (id === docRequest.current) setBusyAction(null);
    }
  }, [activeSource, isLanhu, section]);

  const afterLogin = useCallback(() => {
    if (!isLanhu) void readDocument('refresh');
  }, [isLanhu, readDocument]);

  useEffect(() => {
    let cancelled = false;
    setCatalog(null);
    setCacheWarning(undefined);
    setQueue(null);
    setSchedule(null);
    setPreviewPage(null);
    setActivePageUrl('');
    clearDocument();
    setBusyAction(null);
    setSyncBlocked(undefined);
    setRefreshingPageUrl(null);
    setCheckedUrls([]);
    setCatalogTab('current');
    setOnlyCached(false);
    setCollapsedGroups({});
    setLightboxSrc(null);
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
    } else if (activeSource && section !== 'feishu') {
      void readDocument('read');
    }
    return () => {
      cancelled = true;
      generation.current++;
      docRequest.current++;
    };
  }, [activeSource, isLanhu, section, clearDocument, readDocument, runLanhuOp]);

  // Only observe the local catalog here. The daemon owns the timer and network I/O.
  useEffect(() => {
    if (!activeSource || !isLanhu || (!queue?.running && !schedule?.enabled)) return;
    let polling = false;
    let cancelled = false;
    const poll = async () => {
      if (document.hidden || polling || busyAction || showSchedule) return;
      polling = true;
      try {
        const res = await runLanhuOp('get', undefined, true);
        if (cancelled || !res || res.queue?.running) return;
        if (queue?.running) setRefreshingPageUrl(null);
        if (activePageUrl && (queue?.running || res.schedule?.lastSyncAt !== schedule?.lastSyncAt)) {
          await runLanhuOp('page', { pageUrl: activePageUrl }, true);
        }
      } finally { polling = false; }
    };
    const timer = window.setInterval(poll, queue?.running || schedule?.running ? 2500 : 15_000);
    document.addEventListener('visibilitychange', poll);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', poll);
    };
  }, [busyAction, queue?.running, schedule?.enabled, schedule?.running, schedule?.lastSyncAt,
    activeSource, isLanhu, activePageUrl, runLanhuOp, showSchedule]);

  const saveSchedule = async () => {
    const current = generation.current;
    if (schedEnabled && catalog && (catalog.selectedUrls.length !== checkedUrls.length ||
        checkedUrls.some(url => !catalog.selectedUrls.includes(url)))) {
      const saved = await runLanhuOp('select', { selectedUrls: checkedUrls });
      if (!saved || current !== generation.current) return;
      if (saved.catalog?.selectedUrls.length !== checkedUrls.length) {
        setContentError('蓝湖目录已更新，请重新确认勾选范围。');
        return;
      }
    }
    const result = await runLanhuOp('schedule', { schedule: { enabled: schedEnabled, minutes: schedEnabled ? schedMinutes : schedule?.minutes ?? 60 } });
    if (result && current === generation.current) setShowSchedule(false);
  };

  const handleAddSource = async () => {
    if (adding || loading || !canSave || (workspace && !targetRoot.trim())) return;
    const cleanUrl = newUrl.trim();
    const cleanAlias = newAlias.trim() || `src-${Date.now().toString(36)}`;
    if (!URL.canParse(cleanUrl) || !['https:', 'http:'].includes(new URL(cleanUrl).protocol)) {
      toast.error('请粘贴完整的 HTTP 或 HTTPS 链接');
      return;
    }
    const url = new URL(cleanUrl);
    if (url.username || url.password || Array.from(url.searchParams.keys()).some(key =>
      /^(access_token|api[_-]?key|password|authorization)$/i.test(key))) {
      toast.error('请移除链接中的访问凭据，保存链接后通过登录窗口验证。');
      return;
    }
    const detected = sourceSection({ url: cleanUrl });
    if (detected !== 'other' && detected !== section) {
      toast.error('链接与当前分类不符，请在对应页面添加。');
      return;
    }
    const duplicate = sources.some(s => {
      if (s.scope === 'workspace' && s.root !== targetRoot) return false;
      const item = s.scope === 'workspace' ? s.item : s.entry;
      return item.alias.toLowerCase() === cleanAlias.toLowerCase();
    });
    if (duplicate) {
      toast.error('已有同名资料源，请更换别名。');
      return;
    }
    setAdding(true);
    try {
      const globalId = await sourcesBridge.saveSource(targetRoot, {
        alias: cleanAlias,
        label: newLabel.trim() || cleanAlias,
        url: cleanUrl,
        kind: sourceKinds[section],
      });
      if (currentRead.current?.signal.aborted) return;
      toast.success(`已添加资料源：${newLabel.trim() || cleanAlias}`);
      setNewAlias('');
      setNewLabel('');
      setNewUrl('');
      setShowAdd(false);
      setSourceSearch('');
      await loadSources();
      setSelectedKey(globalId ? `gl:${globalId}` : sourceKey(targetRoot, cleanAlias));
    } catch (err) {
      if (!currentRead.current?.signal.aborted) toast.error(sourceMessage(err));
    } finally {
      setAdding(false);
    }
  };

  const confirmRemoveSource = async () => {
    if (!removeTarget || removing) return;
    setRemoving(true);
    try {
      if (removeTarget.scope === 'global') await sourcesBridge.removeGlobalSource(removeTarget.entry);
      else await sourcesBridge.removeSource(removeTarget.root, removeTarget.item.alias);
      if (currentRead.current?.signal.aborted) return;
      toast.success(`已移除资料源：${removeTarget.title}`);
      setRemoveTarget(null);
      await loadSources();
    } catch (err) {
      if (!currentRead.current?.signal.aborted) toast.error(sourceMessage(err));
    } finally {
      setRemoving(false);
    }
  };

  const openSource = async (source: UnifiedSource) => {
    try { await sourcesBridge.openUrl(sourceUrl(source)); }
    catch (err) { toast.error(sourceMessage(err)); }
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
    const current = generation.current;
    setRefreshingPageUrl(url);
    try {
      const res = await runLanhuOp('enqueue-refresh', { selectedUrls: [url] });
      if (current !== generation.current) return;
      if (!res) {
        setRefreshingPageUrl(null);
      } else if (!res.queue?.running) {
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
    try {
      await navigator.clipboard.writeText(text);
      toast.success(msg);
    } catch {
      toast.error('无法写入剪贴板，请检查剪贴板权限。');
    }
  };

  return (
    <div className={`flex min-h-0 flex-col gap-3 ${section === 'feishu' ? '' : 'h-full'}`}>
      {/* Compact Single-Row Source Switcher & Actions Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border)] pb-3">
        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
          <h2 className="shrink-0 text-sm font-semibold">{sectionLabels[section]}{section === 'feishu' && '链接'}</h2>
          <Select value={activeSource?.title ?? ''} onValueChange={title => {
            const selected = allSources.find(source => source.title === title);
            if (selected) setSelectedKey(selected.key);
          }}>
            <SelectTrigger aria-label={`选择${sectionLabels[section]}资料源`} className="min-w-[220px] max-w-[360px] flex-1 font-medium">
              <SelectValue placeholder="暂无资料源…" />
            </SelectTrigger>
            <SelectContent>
              {allSources.map((s) => (
                <SelectItem key={s.key} value={s.title}>
                  {s.title}
                  {s.scope === 'global' ? ' (全局)' : ''}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        <div className="flex shrink-0 flex-wrap items-center gap-1.5">
          {onOpen && activeSource && (
            <Button size="sm" onClick={() => onOpen(sourceUrl(activeSource), activeSource.scope === 'workspace' ? activeSource.root : '')}>打开链接</Button>
          )}
          {isLanhu && (
            <>
              <Button
                variant="primary"
                size="sm"
                className="whitespace-nowrap"
                disabled={busyAction !== null || !!syncBlocked}
                onClick={() => void runLanhuOp('sync')}
              >
                <FolderSync className="h-3.5 w-3.5 shrink-0" />
                同步目录
              </Button>
              <Button
                variant="outline"
                size="sm"
                className="whitespace-nowrap"
                disabled={busyAction !== null || !!syncBlocked || checkedUrls.length === 0}
                onClick={() => void runLanhuOp('enqueue', { selectedUrls: checkedUrls })}
              >
                拉取 ({checkedUrls.length})
              </Button>
              <Popover open={showSchedule} onOpenChange={open => {
                if (open) {
                  setSchedEnabled(schedule?.enabled ?? false);
                  setSchedMinutes(schedule?.minutes ?? 60);
                }
                setShowSchedule(open);
              }}>
                <PopoverTrigger asChild>
                  <Button variant="outline" size="sm" className="whitespace-nowrap">
                    <Clock className="h-3.5 w-3.5 shrink-0" />
                    {schedule?.paused ? '定时已暂停' : schedule?.running ? '定时拉取中' : schedule?.enabled ? `每 ${schedule.minutes} 分钟` : '定时关闭'}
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
                        aria-label="定时拉取间隔"
                        value={schedMinutes || ''}
                        onChange={(e) => setSchedMinutes(Number(e.target.value))}
                        className="h-6 w-16 rounded border border-[var(--border)] bg-[var(--bg)] px-1.5 text-[11px]"
                      />
                      <span className="text-[var(--fg-muted)]">分钟</span>
                    </div>
                  )}
                  {schedEnabled && <p className="text-xs text-[var(--fg-muted)]">
                    {checkedUrls.length ? `保存并定时刷新勾选的 ${checkedUrls.length} 页。` : '未勾选时，仅刷新已缓存页。'}
                    间隔至少 10 分钟，后台服务运行时生效。
                  </p>}
                  <div className="flex justify-end gap-1.5">
                    <Button variant="ghost" size="sm" onClick={() => setShowSchedule(false)}>取消</Button>
                    <Button
                      variant="primary"
                      size="sm"
                      disabled={busyAction !== null || (schedEnabled && (!!syncBlocked || !Number.isSafeInteger(schedMinutes) || schedMinutes < 10))}
                      onClick={() => void saveSchedule()}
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
                    disabled={busyAction !== null || !!syncBlocked || checkedUrls.length === 0}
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
                {activeSource && (
                  <button
                    type="button"
                    onClick={() => {
                      setShowMoreMenu(false);
                      void openSource(activeSource);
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
                  管理资料源 ({allSources.length})
                </button>
                {activeSource && (
                  <button
                    type="button"
                    onClick={() => {
                      setShowMoreMenu(false);
                      setRemoveTarget(activeSource);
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
          <Button variant="outline" size="sm" aria-label="刷新资料源" onClick={() => void loadSources()} disabled={loading} title="刷新资料源">
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
          </Button>
        </div>
      </div>

      {loadError && <StateBanner kind="error" message={loadError} />}

      {isLanhu && schedule && (schedule.enabled || schedule.message) && (
        <div role="status" aria-label="蓝湖定时状态" className="flex flex-wrap items-center gap-x-4 gap-y-1 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-xs text-[var(--fg-muted)]">
          <span className="font-medium text-[var(--fg)]">{schedule.paused ? '定时拉取已暂停' : schedule.running ? '正在定时拉取' : schedule.enabled ? '定时拉取已开启' : '定时拉取不可用'}</span>
          {schedule.lastAttemptAt && <span>最近尝试 {new Date(schedule.lastAttemptAt).toLocaleString()}</span>}
          {schedule.lastSyncAt && <span>上次成功 {new Date(schedule.lastSyncAt).toLocaleString()}</span>}
          {!schedule.paused && !schedule.running && schedule.nextRunAt && <span>下次执行 {new Date(schedule.nextRunAt).toLocaleString()}</span>}
          {schedule.message && !schedule.running && <span>{sourceMessage(schedule.message)}</span>}
          {schedule.paused && activeSource?.scope === 'workspace' && <Button variant="outline" size="sm" disabled={!!busyAction}
            onClick={async () => { if (await runLanhuOp('resume-schedules')) await runLanhuOp('get'); }}>
            {workspace ? '恢复工作区调度' : '恢复项目调度'}
          </Button>}
        </div>
      )}
      {activeSource && section !== 'feishu' && (
        <SourceLoginBar key={JSON.stringify([activeSource.key, sourceUrl(activeSource), activeSource.scope === 'global' && activeSource.entry.revision])}
          source={activeSource} workspaceName={workspace?.name} lanhu={isLanhu}
          accessError={/登录|权限|会话|401|403/.test(contentError)}
          disabled={busyAction !== null && busyAction !== 'read' && busyAction !== 'refresh'}
          onFinish={afterLogin} onForget={clearDocument} />
      )}
      {contentError && <StateBanner kind="error" message={contentError} />}

      {/* Collapsible Add Source Panel */}
      {showAdd && (
        <Card className="grid grid-cols-1 gap-2 p-3 sm:grid-cols-12 [&_input]:min-w-0">
          <span className="self-center truncate text-xs text-[var(--fg-muted)] sm:col-span-2">
            {workspace?.name ?? (targetRoot ? '当前工作区' : '全局资料')}
          </span>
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
            placeholder={`粘贴${sectionLabels[section]}链接…`}
            className="h-8 rounded-md border border-[var(--border)] bg-[var(--bg)] px-2.5 text-xs sm:col-span-4"
          />
          <div className="flex items-center justify-end gap-1.5 sm:col-span-2">
            <Button variant="primary" size="sm" disabled={adding || loading || !canSave} onClick={() => void handleAddSource()}>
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
            <span className="text-xs font-semibold">资料源管理 ({allSources.length})</span>
            <div className="flex items-center gap-2">
              <input
                value={sourceSearch}
                onChange={(e) => setSourceSearch(e.target.value)}
                placeholder="筛选资料源…"
                className="h-7 w-44 rounded border border-[var(--border)] bg-[var(--bg)] px-2 text-xs"
              />
              <Button variant="ghost" size="sm" onClick={() => { setShowManageSources(false); setSourceSearch(''); }}>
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
                    setSourceSearch('');
                    setShowManageSources(false);
                  }}
                  className={`flex cursor-pointer items-center justify-between gap-2 rounded border px-2.5 py-1.5 text-xs ${
                    s.key === activeSource?.key ? 'border-[var(--fg)] bg-[var(--surface)]' : 'border-[var(--border)]'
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
                    <span className="truncate font-medium">{s.title}</span>
                  </div>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      setRemoveTarget(s);
                    }}
                    className="text-[var(--fg-muted)] hover:text-[var(--danger-fg)]"
                  >
                    <Trash2 className="h-3 w-3" />
                  </button>
                </div>
              );
            })}
          </div>
        </Card>
      )}

      {/* Spacious 2-Pane Focus Workbench */}
      {section === 'feishu' || (!activeSource && loadError) ? null : !activeSource ? (
        <StateBanner kind={loading ? 'loading' : 'empty'} message={loading ? '正在读取资料源…' : '暂无资料源，可点击「添加」登记链接。'} />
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
                <button type="button" disabled={busyAction !== null || !!syncBlocked} onClick={() => void runLanhuOp('retry-failed')} className="underline">
                  重试
                </button>
              </div>
            )}

            {syncBlocked && (
              <div className="rounded border border-[var(--border)] bg-[var(--surface)] px-2 py-1 text-[11px] text-[var(--fg-muted)]">
                只读模式 · {syncBlocked === 'disabled' ? '蓝湖插件已停用' : syncBlocked === 'circuit_open' ? '蓝湖服务暂时熔断' : '蓝湖服务不可用'}，仍可查看缓存。
              </div>
            )}

            {queue?.lastError && <StateBanner kind="error" message={sourceMessage(queue.lastError)} />}

            {cacheWarning && <StateBanner kind="error" message={sourceMessage(cacheWarning)} />}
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
                        disabled={busyAction !== null || !!syncBlocked || refreshingPageUrl === previewPage.url}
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
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border)] pb-2">
            <div>
              <div className="text-sm font-semibold">{activeSource.title}</div>
              <div className="text-xs text-[var(--fg-muted)]" role="status">
                {readAt ? `${contentError ? '显示上次读取的正文 · ' : '读取于 '}${new Date(readAt).toLocaleTimeString()}`
                  : sourceOrigin(sourceUrl(activeSource))}
              </div>
            </div>
            <div className="flex items-center gap-2">
              <Button variant="outline" size="sm" onClick={() => void openSource(activeSource)}>
                <ExternalLink className="h-3.5 w-3.5" />打开原链接
              </Button>
              <Button variant="primary" size="sm" disabled={busyAction !== null} onClick={() => void readDocument('refresh')}>
                <RefreshCw className={`h-3.5 w-3.5 ${busyAction === 'refresh' ? 'animate-spin' : ''}`} />
                {busyAction === 'refresh' ? '拉取中…' : '刷新正文'}
              </Button>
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
              {busyAction ? '正在读取正文…' : '点击「刷新正文」重新读取，或打开原链接查看。'}
            </div>
          )}
        </Card>
      )}

      {/* Confirm Remove Source Dialog */}
      <Dialog open={Boolean(removeTarget)} onOpenChange={(next) => !next && !removing && setRemoveTarget(null)}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle>确认移除资料源</DialogTitle>
            <DialogDescription>
              将移除资料源「{removeTarget && removeTarget.title}」，本地已生成的对话记录不受影响。
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" size="sm" disabled={removing} onClick={() => setRemoveTarget(null)}>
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
