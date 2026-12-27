import type { PluginRuntimeContext } from '@quiai/loom-protocol';
import { loadLanhuAdapter } from '../plugins/adapters.js';
import type { LanhuCatalogPage, LanhuCapture } from './lanhu-policy.js';
import type { LanhuPage } from './lanhu-reader.js';
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { IpcClient } from '../ipc/client.js';
import { IpcServer } from '../ipc/server.js';
import { editSession, privateJson, savedState, scopedState, sessionFile, withSavedState, type State } from './document-state.js';
import type { Browser, BrowserContext } from 'playwright-core';
import { atomicJson } from '../../runtime/operation-history.mjs';
import type { ShadowWorkspace } from '../workspace/shadow-workspace.js';
import { BrowserDocumentRequired, documentUrl, fetchStaticDocument, loginRequired, maxDocumentBytes, readDocument } from './document-reader.js';

import { readLanhu, readLanhuCatalog, readLanhuPagesBatch } from './lanhu-reader.js';
import { clearLanhuCooldown } from './lanhu-policy.js';

export async function launchDocumentBrowser(headless: boolean) {
  const { chromium } = await import('playwright-core');
  const bins = [
    process.env.QUITEER_BROWSER_PATH,
    chromium.executablePath(),
    '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
  ];
  for (const dir of [process.env.PROGRAMFILES, process.env['PROGRAMFILES(X86)'], process.env.LOCALAPPDATA]) {
    if (dir) bins.push(path.join(dir, 'Google/Chrome/Application/chrome.exe'), path.join(dir, 'Microsoft/Edge/Application/msedge.exe'));
  }
  const executablePath = bins.find(p => p && fs.existsSync(p));
  if (!executablePath) throw new Error('请安装 Chrome、Chromium 或 Edge，或设置 QUITEER_BROWSER_PATH 后重启守护进程。');
  return chromium.launch({ executablePath, headless, chromiumSandbox: true });
}

export function hasLanhuSession(workspace: ShadowWorkspace, address: string): boolean {
  const url = documentUrl(address);
  const saved = savedState(sessionFile(workspace, url, true), url, true);
  return !!saved?.state && !saved.rejected;
}

function explicitCredentials(plugin?: PluginRuntimeContext) {
  return [plugin?.config.cookie, plugin?.config.token].some(value => typeof value === 'string' && value.trim());
}

async function withDocumentBrowser<T>(
  run: (browser: Browser) => Promise<T>,
  signal?: AbortSignal,
): Promise<T> {
  signal?.throwIfAborted();
  const browser = await launchDocumentBrowser(true);
  let closing: Promise<void> | undefined;
  const close = () => closing ??= browser.close().catch(() => {});
  const abort = () => { void close(); };
  signal?.addEventListener('abort', abort, { once: true });
  try {
    signal?.throwIfAborted();
    return await run(browser);
  } finally {
    signal?.removeEventListener('abort', abort);
    // The read has settled. Chromium can spend tens of seconds waiting for
    // helper processes to exit. Do not replace a completed read or a precise
    // permission error with an idle timeout while the private browser closes.
    const shutdown = close();
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      await Promise.race([shutdown, new Promise<void>(resolve => { timer = setTimeout(resolve, 1500); })]);
    } finally { clearTimeout(timer); }
  }
}

async function createReadContext(browser: Browser, url: URL, state?: State, plugin?: PluginRuntimeContext): Promise<BrowserContext> {
  const context = await browser.newContext({
    storageState: state, serviceWorkers: 'block', extraHTTPHeaders: { 'Cache-Control': 'no-cache' }, acceptDownloads: false,
  }).catch(() => { throw new Error('无法创建文档浏览器环境，请检查浏览器或重新登录。'); });
  if (plugin && explicitCredentials(plugin)) {
    const { applyLanhuCredentials } = await loadLanhuAdapter();
    await applyLanhuCredentials(context, url, plugin);
  }
  plugin?.reportProgress?.();
  return context;
}

async function readInBrowser(url: URL, query: string, state?: State, prototype = false, started?: () => void, plugin?: PluginRuntimeContext, capture?: (data: LanhuCapture) => void): Promise<string> {
  return withDocumentBrowser(async browser => {
    const context = await createReadContext(browser, url, state, plugin);
    if (prototype) return await readLanhu(context, url, query, started, plugin?.reportProgress, capture);
    // Direct downloads (including private YAML) may never produce a browser page.
    if (state?.cookies.length) {
      try {
        return await fetchStaticDocument(url, query, async target => {
          const cookies = await context.cookies(target.href);
          return cookies.map(cookie => cookie.name + '=' + cookie.value).join('; ');
        });
      } catch (error) {
        if (!(error instanceof BrowserDocumentRequired) && !(error instanceof Error && error.message === loginRequired)) throw error;
      }
    }
    await context.route('**/*', route => {
      const request = route.request();
      const address = new URL(request.url());
      const sameSite = address.origin === url.origin;
      // Do not send saved credentials to redirected sites, or submit forms on behalf of the reader.
      if (!['GET', 'HEAD'].includes(request.method()) || (!sameSite && (state || request.isNavigationRequest()))) return route.abort();
      return route.continue();
    });
    const page = await context.newPage();
    const res = await page.goto(url.href, { timeout: 15_000, waitUntil: 'domcontentloaded' }).catch(() => {
      throw new Error('文档导航失败，请检查链接、网络或重新登录此站点。');
    });
    if (!res || [401,403].includes(res.status()) || new URL(page.url()).origin !== url.origin) throw new Error(loginRequired);
    if (!res.ok()) throw new Error('文档读取失败 HTTP ' + res.status());
    const mime = res.headers()['content-type'] ?? '';
    if (Number(res.headers()['content-length']) > maxDocumentBytes) throw new Error('文档超过 4 MiB。');
    if (/json|ya?ml|text\/(plain|markdown)/i.test(mime)) return readDocument(await res.text(), mime, url, query);
    await page.waitForLoadState('networkidle', { timeout: 4500 }).catch(() => {});
    if (new URL(page.url()).origin !== url.origin) throw new Error(loginRequired);
    // Swagger UI exposes the fetched spec, including collapsed operations and schemas.
    const spec = await page.evaluate((limit) => {
      const ui = (window as unknown as { ui?: { specSelectors?: { specJson?: () => { toJS(): unknown } } } }).ui;
      const data = ui?.specSelectors?.specJson?.()?.toJS();
      const text = data && JSON.stringify(data);
      return typeof text === 'string' && text.length <= limit ? text : '';
    }, maxDocumentBytes);
    return readDocument(spec || await page.content(), spec ? 'application/json' : 'text/html', new URL(page.url()), query, Boolean(spec));
  }, plugin?.signal);
}

export async function readSourceDocument(workspace: ShadowWorkspace, address: string, query: string, prototype = false, started?: () => void, plugin?: PluginRuntimeContext, capture?: (data: LanhuCapture) => void): Promise<string> {
  const url = documentUrl(address);
  const file = sessionFile(workspace, url, prototype);
  return withSavedState(file, url, prototype, async state => {
    if (state || prototype) return readInBrowser(url, query, state, prototype, started, plugin, capture);
    try { return await fetchStaticDocument(url, query); }
    catch (error) {
      if (!(error instanceof BrowserDocumentRequired)) throw error;
      return readInBrowser(url, query);
    }
  }, explicitCredentials(plugin));
}

async function withLanhuBrowser<T>(
  workspace: ShadowWorkspace, address: string, plugin: PluginRuntimeContext,
  run: (context: BrowserContext, url: URL) => Promise<T>,
): Promise<T> {
  const url = documentUrl(address);
  const file = sessionFile(workspace, url, true);
  return withSavedState(file, url, true, state => withDocumentBrowser(async browser =>
    run(await createReadContext(browser, url, state, plugin), url), plugin.signal), explicitCredentials(plugin));
}

export function syncLanhuCatalogFromSource(workspace: ShadowWorkspace, address: string, plugin: PluginRuntimeContext): Promise<LanhuCatalogPage[]> {
  return withLanhuBrowser(workspace, address, plugin, (context, url) => readLanhuCatalog(context, url, plugin.reportProgress));
}

export function fetchLanhuPagesFromSource(
  workspace: ShadowWorkspace, address: string, targets: Array<{ title: string; url: string }>,
  plugin: PluginRuntimeContext, started: () => void, onPage: (page: LanhuPage) => void, shouldAbort: () => boolean,
) {
  return withLanhuBrowser(workspace, address, plugin, (context, url) =>
    readLanhuPagesBatch(context, url, targets, { started, onPage, shouldAbort, reportProgress: plugin.reportProgress, captureScreenshot: true }));
}

export type LoginAction = 'start' | 'finish' | 'forget' | 'status';
const waiting = '等待完成登录';
const closed = '登录窗口已关闭或已过期，请重新登录。';
const pending = new Map<string, () => Promise<void>>();

// Only the owning process touches the interactive browser. Other clients send
// actions via private local IPC. No browser endpoint or unconfirmed state is saved.
function endpoint(file: string, id: string) {
  return process.platform === 'win32' ? '\\\\.\\pipe\\loom-login-' + id
    : path.join(path.dirname(path.dirname(file)), 'l-' + id.slice(0, 12));
}

function owner(file: string) {
  const id = privateJson(file + '.pending');
  if (id === undefined) return;
  if (typeof id !== 'string' || !/^[a-f0-9]{32}$/.test(id)) throw new Error('登录窗口记录异常。');
  return id;
}

function unlinkOwner(file: string, id: string) {
  if (owner(file) === id) fs.rmSync(file + '.pending', { force: true });
}

async function openLogin(file: string, url: URL, prototype: boolean) {
  const id = randomUUID().replaceAll('-', '');
  const server = new IpcServer(endpoint(file, id));
  let browser: Browser | undefined;
  let context: BrowserContext | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const close = async () => {
    if (pending.get(file) !== close) return;
    pending.delete(file);
    clearTimeout(timer);
    // The current IPC handler may still owe the caller a response.
    void server.stop();
    try { editSession(file, () => unlinkOwner(file, id)); }
    finally { await browser?.close(); }
  };
  const active = () => pending.get(file) === close && owner(file) === id;
  server.register('document_login', async raw => {
    const request = raw as { id: string; action: LoginAction; href: string };
    if (request.id !== id || !active()) throw new Error(closed);
    if (request.action === 'forget') {
      editSession(file, () => {
        if (!active()) throw new Error(closed);
        fs.rmSync(file, { force: true });
        unlinkOwner(file, id);
      });
      await close();
      return '已清除此工作区的站点登录';
    }
    if (request.action === 'status' || request.action === 'start') return waiting;
    if (request.action !== 'finish' || request.href !== url.href) throw new Error('请从打开登录窗口的原链接确认登录。');
    if (!context) throw new Error('登录窗口正在打开，请稍后确认。');
    const captured = await context.storageState({ indexedDB: true }).catch(() => {
      throw new Error('无法读取登录窗口会话，请重新登录。');
    });
    const state = scopedState(captured, url, prototype);
    if (!state) throw new Error('未发现本站登录会话，请先完成登录。');
    // Replay only the captured state in a fresh context, including for Lanhu.
    await readInBrowser(url, prototype ? '目录' : '', state, prototype);
    editSession(file, () => {
      if (!active()) throw new Error(closed);
      if (prototype) clearLanhuCooldown(url.href);
      atomicJson(file, state);
      unlinkOwner(file, id);
    });
    await close();
    return prototype ? '登录已保存；点击「同步目录」后选择要拉取的页面。' : '登录已保存，已成功试读文档';
  });
  await server.start();
  try {
    editSession(file, () => {
      if (owner(file)) throw new Error('已有登录窗口，请刷新后重试。');
      atomicJson(file + '.pending', id);
      pending.set(file, close);
    });
    browser = await launchDocumentBrowser(false);
    if (!active()) { await browser.close(); throw new Error(closed); }
    const cleanup = () => { void close().catch(() => {}); };
    timer = setTimeout(cleanup, 10 * 60_000);
    timer.unref();
    browser.once('disconnected', cleanup);
    const login = await browser.newContext({ acceptDownloads: false });
    const page = await login.newPage();
    await page.goto(url.href, { waitUntil: 'domcontentloaded', timeout: 20_000 }).catch(() => {
      throw new Error('登录页面打开失败，请检查链接或网络。');
    });
    if (!active()) throw new Error(closed);
    context = login;
    return waiting;
  } catch (error) {
    if (pending.get(file) === close) await close();
    else void server.stop();
    throw error;
  }
}

export async function documentSession(workspace: ShadowWorkspace, address: string, action: LoginAction, prototype = false): Promise<string> {
  const url = documentUrl(address);
  const file = sessionFile(workspace, url, prototype);
  const id = owner(file);
  if (id) {
    const client = new IpcClient(endpoint(file, id));
    try {
      return await client.call<string>('document_login', { id, action, href: url.href }, 55_000);
    } catch (error) {
      if (!['ENOENT', 'ECONNREFUSED'].includes((error as NodeJS.ErrnoException).code ?? '')) throw error;
      editSession(file, () => unlinkOwner(file, id));
    }
  }
  if (action === 'status') {
    const saved = savedState(file, url, prototype);
    return !saved ? '未保存登录' : saved.rejected || !saved.state ? '登录已失效或无访问权限，请重新登录' : '已保存本机登录';
  }
  if (action === 'forget') {
    editSession(file, () => {
      if (owner(file)) throw new Error('登录窗口已变化，请刷新后重试。');
      fs.rmSync(file, { force: true });
    });
    return '已清除此工作区的站点登录';
  }
  if (action === 'start') return openLogin(file, url, prototype);
  if (action === 'finish') throw new Error(closed);
  throw new Error('未知登录操作');
}

export async function closeDocumentLogins(workspace: ShadowWorkspace): Promise<void> {
  const dir = path.join(workspace.paths.rootDir, 'document-sessions');
  await Promise.allSettled([...pending].filter(([file]) => path.dirname(file) === dir).map(([, close]) => close()));
}
