import { previewImage } from './lanhu-pages.js';
import type { PluginRuntimeContext } from '@quiai/loom-protocol';
import {
  cancelLanhuQueue,
  confirmLanhuBlank,
  LanhuDeferredError,
  enqueueLanhuSelectedPages,
  getLanhuCatalogState,
  pullLanhuSelectedPages,
  readLanhuCachedPage,
  retryFailedLanhuPages,
  syncLanhuCatalog,
  updateLanhuSelection,
} from './lanhu-policy.js';
import type { LanhuBatchFetcher, LanhuCatalogPage, LanhuPullResult } from './lanhu-policy.js';
import type { LanhuPage } from './lanhu-reader.js';

export interface LanhuCatalogParams {
  alias: string;
  schedule?: unknown;
  action: 'schedule' | 'get' | 'sync' | 'select' | 'pull' | 'refresh' | 'enqueue' | 'enqueue-refresh' | 'retry-failed' | 'confirm-blank' | 'cancel' | 'page';
  selectedUrls?: string[];
  pageUrl?: string;
}

interface CatalogHost {
  syncBlocked?: 'disabled' | 'circuit_open' | 'unavailable';
  run<T>(action: string, task: (ctx: PluginRuntimeContext) => Promise<T>, batchSize?: number): Promise<T>;
  sync(ctx: PluginRuntimeContext): Promise<LanhuCatalogPage[]>;
  fetch(
    ctx: PluginRuntimeContext, targets: Parameters<LanhuBatchFetcher>[0],
    started: () => void, onPage: (page: LanhuPage) => void, shouldAbort: () => boolean,
  ): Promise<LanhuPage[]>;
}

function checkBatchSignal(signal: AbortSignal) {
  if (signal.aborted) throw new LanhuDeferredError('本次蓝湖拉取超时，已保留本地内容，可手动重试未完成页。');
}

function queueOperation<T>(
  host: CatalogHost, action: string, batchSize: number,
  enqueue: (ctx: PluginRuntimeContext, track: (completion: Promise<LanhuPullResult>) => void) => T,
): Promise<T> {
  return new Promise((resolve, reject) => {
    void host.run('catalog:' + action, async ctx => {
      let completion: Promise<LanhuPullResult> | undefined;
      const accepted = enqueue(ctx, pending => { completion = pending; });
      resolve(accepted);
      await completion;
    }, batchSize).catch(reject);
  });
}

// The existing machine-wide policy lock covers actual network I/O, including
// queued jobs. This guard also covers the gap between catalog and page reads.
const syncing = new Set<string>();

export async function manageCatalog(projectDir: string, address: string, params: LanhuCatalogParams, host: CatalogHost) {
  if (!['sync', 'pull', 'refresh', 'enqueue', 'enqueue-refresh', 'retry-failed'].includes(params.action)) {
    return operation(projectDir, address, params, host);
  }
  if (syncing.has(projectDir)) throw new LanhuDeferredError('本地已有蓝湖同步正在进行。');
  syncing.add(projectDir);
  try { return await operation(projectDir, address, params, host); }
  finally { syncing.delete(projectDir); }
}

export async function scheduledCatalog(projectDir: string, address: string, host: CatalogHost, current: () => boolean) {
  if (syncing.has(projectDir) || getLanhuCatalogState(projectDir, address).queue?.running) {
    throw new LanhuDeferredError('已有蓝湖同步正在进行。');
  }
  syncing.add(projectDir);
  try {
    const { catalog } = await host.run('catalog:sync', ctx => syncLanhuCatalog(projectDir, address, () => host.sync(ctx)));
    const selected = new Set(catalog.selectedUrls);
    for (const page of catalog.pages) if (page.blankConfirmedBy) selected.delete(page.url);
    const urls = catalog.pages.filter(page => !page.blankConfirmedBy &&
      (selected.size ? selected.has(page.url) : page.syncedAt !== undefined)).map(page => page.url);
    if (!current() || !urls.length) return '目录已同步，暂无需要刷新的页面。';
    const result = await operation(projectDir, address, { alias: '', action: 'refresh', selectedUrls: urls }, host, current);
    if (!('pulledCount' in result) || result.pulledCount + result.skippedCount < urls.length) {
      throw new LanhuDeferredError(result.compactText);
    }
    return '已同步目录，刷新 ' + result.pulledCount + ' 页。';
  } finally { syncing.delete(projectDir); }
}

async function operation(projectDir: string, address: string, params: LanhuCatalogParams, host: CatalogHost, stillScheduled?: () => boolean) {
  if (params.action === 'get') {
    const state = getLanhuCatalogState(projectDir, address);
    const failedCount = state.catalog?.failedPages?.length ?? 0;
    const syncedCount = state.catalog?.pages.filter(p => p.syncedAt && !p.blankConfirmedBy).length ?? 0;
    const confirmedCount = state.catalog?.pages.filter(p => p.blankConfirmedBy === 'user').length ?? 0;
    const summary = state.queue?.running
      ? `正在队列拉取：${state.queue.completed} / ${state.queue.total} 页${state.queue.currentTitle ? `（${state.queue.currentTitle}）` : ''}…`
      : state.catalog
        ? `已同步 ${syncedCount} / ${state.catalog.pages.length} 页${confirmedCount ? '，人工确认空白 ' + confirmedCount + ' 页' : ''}${failedCount ? '（' + failedCount + ' 页待重试）' : ''}。`
        : '尚未同步蓝湖目录。';
    const compactText = [summary, state.cacheWarning].filter(Boolean).join('\n');
    return { ...state, compactText, ...(host.syncBlocked && { syncBlocked: host.syncBlocked }) };
  }
  if (params.action === 'sync') {
    const saved = await host.run('catalog:sync', ctx => syncLanhuCatalog(projectDir, address, () => host.sync(ctx)));
    const state = getLanhuCatalogState(projectDir, address);
    const summary = `已同步蓝湖目录，共 ${saved.catalog.pages.length} 个页面。`;
    return { ...state, queue: null, compactText: [summary, state.cacheWarning].filter(Boolean).join('\n') };
  }
  if (params.action === 'select') {
    const saved = updateLanhuSelection(projectDir, address, params.selectedUrls ?? []);
    return { ...saved, queue: null, compactText: `已保存勾选 ${saved.catalog.selectedUrls.length} 个页面。` };
  }
  if (params.action === 'confirm-blank') {
    if (!Array.isArray(params.selectedUrls) || params.selectedUrls.length !== 1 || typeof params.selectedUrls[0] !== 'string') {
      throw new Error('请指定一个要确认的空白页面。');
    }
    return { ...confirmLanhuBlank(projectDir, address, params.selectedUrls[0]), compactText: '已在本地标记为人工确认空白页。' };
  }
  if (params.action === 'cancel') {
    const state = cancelLanhuQueue(projectDir, address);
    return { ...state, compactText: '已请求停止拉取队列，已保存已完成页面。' };
  }
  if (params.action === 'page') {
    if (!params.pageUrl) throw new Error('请指定要查看的蓝湖页面地址。');
    const page = readLanhuCachedPage(projectDir, address, params.pageUrl);
    const blankText = page?.blankConfirmedBy === 'user' ? '人工确认空白页（0 字）' : '已确认空白页（0 字）';
    const screenshot = previewImage(page?.screenshotPath);
    return { page: page && screenshot ? { ...page, screenshot } : page, compactText: page?.blank && page.body === '' ? blankText : page?.body ?? '该页面尚未拉取到本地。' };
  }
  const runBatch = (ctx: PluginRuntimeContext): LanhuBatchFetcher => async (
    targets: Array<{ title: string; url: string }>,
    started: () => void,
    onPage: Parameters<LanhuBatchFetcher>[2],
    shouldAbort: () => boolean,
  ) => {
    const origin = stillScheduled ? 'scheduled' as const : 'manual' as const;
    const pending = new Set(targets.map(item => item.url));
    try {
      const fetched = await host.fetch(ctx, targets, started, item => {
        checkBatchSignal(ctx.signal);
        onPage({ ...item, ...(!item.blank && { origin }), at: Date.now() });
        if (pending.delete(item.url)) ctx.reportProgress?.();
      }, () => ctx.signal.aborted || (stillScheduled && !stillScheduled()) || shouldAbort());
      checkBatchSignal(ctx.signal);
      return fetched.map(item => ({ ...item, ...(!item.blank && { origin }), at: Date.now() }));
    } catch (error) {
      // Closing the browser on timeout can surface a secondary page.goto error.
      checkBatchSignal(ctx.signal);
      throw error;
    }
  };
  const action = params.action;
  if (action === 'enqueue' || action === 'enqueue-refresh' || action === 'retry-failed') {
    // Keep polling, cancellation and duplicate enqueue available while the runtime owns the queue.
    const current = getLanhuCatalogState(projectDir, address);
    if (current.catalog && current.queue?.running) {
      return { ...current, compactText: `拉取队列正在执行中（${current.queue.completed} / ${current.queue.total}）。` };
    }
    const single = action === 'enqueue-refresh' && params.pageUrl;
    const urls = single ? [single] : params.selectedUrls ?? [];
    const batchSize = action === 'retry-failed' && !params.selectedUrls?.length
      ? current.catalog?.failedPages?.length ?? 0 : new Set(urls).size;
    return queueOperation(host, action, batchSize, (ctx, track) => {
      const res = action === 'retry-failed'
        ? retryFailedLanhuPages(projectDir, address, runBatch(ctx), params.selectedUrls, track)
        : enqueueLanhuSelectedPages(projectDir, address, urls, runBatch(ctx),
          { skipCached: action === 'enqueue', preserveSelection: !!single, track });
      const description = action === 'retry-failed'
        ? `已将 ${res.queue.total} 个失败页面重新加入串行队列…`
        : `已加入串行队列（${res.queue.total} 页），将自动控频逐页拉取…`;
      return { ...res, compactText: res.message || description };
    });
  }
  if (action === 'pull' || action === 'refresh') {
    const result = await host.run('catalog:' + action, ctx => pullLanhuSelectedPages(
      projectDir, address, params.selectedUrls ?? [], runBatch(ctx), { skipCached: action === 'pull', preserveSelection: !!stillScheduled },
    ), new Set(params.selectedUrls).size);
    return { ...result, compactText: result.message || `已拉取并保存 ${result.pulledCount} 个页面。` };
  }
  throw new Error('未知的蓝湖目录操作。');
}
