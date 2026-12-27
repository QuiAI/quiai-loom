import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import type { Browser, BrowserContext, Page } from 'playwright-core';
import { atomicJson } from '../../runtime/operation-history.mjs';
import { readWebGrid } from './feishu-web-grid.js';
import { readWebTasks, taskLocation } from './feishu-web-tasks.js';
import { launchDocumentBrowser } from '../tools/document-session.js';
import { editSession, privateJson, storage } from '../tools/document-state.js';

const tasksHome = 'https://www.feishu.cn/messenger/';
const drive = 'https://feishu.cn/drive/home/';
const official = (hostname: string) => /(^|\.)feishu\.cn$/i.test(hostname);
const location = (value: string) => {
  if (!URL.canParse(value)) return;
  const url = new URL(value);
  if (url.protocol === 'https:' && official(url.hostname) && !url.port && !url.username && !url.password) return url;
};
const webSession = { loggedIn: true, authMode: 'web', userName: '飞书网页版' };
const expired = '飞书网页会话已失效，请重新登录。';
function checkedLocation(page: Page) {
  const url = location(page.url());
  if (!url) throw new Error('飞书链接已跳转到其他网站，请检查原始链接。');
  if (/^(?:accounts?|passport)\./.test(url.hostname) || /\/(?:login|signin)(?:\/|$)/.test(url.pathname)) throw new Error(expired);
  return url;
}
const cancelled = '飞书网页登录已取消。';
type State = Awaited<ReturnType<BrowserContext['storageState']>>;

function feishuState(value: unknown): State {
  const parsed = storage.safeParse(value);
  if (!parsed.success) throw new Error('飞书网页会话损坏，请退出后重新登录。');
  const cookies = parsed.data.cookies.filter(c => official(c.domain) && c.value && (c.expires === -1 || c.expires > Date.now() / 1000));
  const origins = parsed.data.origins.filter(site => location(site.origin));
  if (!cookies.length || parsed.data.rejected?.length) throw new Error(expired);
  return { cookies, origins } as State;
}

const driveReady = async (page: Page) => {
  const url = location(page.url());
  if (!url || !/^\/drive(?:\/|$)/.test(url.pathname)) return false;
  const body = await page.locator('body').innerText({ timeout: 1200 }).catch(() => '');
  return !/扫码登录|登录飞书|请先登录|sign in to/i.test(body) &&
    /我的文档库|我的空间|云盘|最近访问|共享空间|My Drive|My Space|Quick Access/i.test(body);
};

async function login(browser: Browser, active: () => boolean) {
  const context = await browser.newContext({ acceptDownloads: false });
  const page = await context.newPage();
  await page.goto(drive, { waitUntil: 'domcontentloaded', timeout: 30_000 });
  const deadline = Date.now() + 180_000;
  while (active() && browser.isConnected() && context.pages().length) {
    if (Date.now() > deadline) throw new Error('飞书网页登录超时，请重试。');
    for (const current of context.pages()) {
      if (!await driveReady(current)) continue;
      const state = feishuState(await context.storageState());
      // Verify the saved session in a fresh context, before publishing it.
      const check = await browser.newContext({ storageState: state, acceptDownloads: false });
      try {
        const verify = await check.newPage();
        await verify.goto(drive, { waitUntil: 'domcontentloaded', timeout: 25_000 });
        for (let i = 0; i < 30 && active(); i++) {
          if (await driveReady(verify)) return feishuState(await check.storageState());
          await delay(500);
        }
        throw new Error('飞书云文档登录验证未通过，请重新登录。');
      } finally { await check.close().catch(() => {}); }
    }
    await delay(500);
  }
  throw new Error(cancelled);
}

async function view(browser: Browser, state: State, url: URL, action: string) {
  const context = await browser.newContext({ storageState: state, acceptDownloads: false, serviceWorkers: 'block' });
  const page = await context.newPage();
  const response = await page.goto(url.href, { waitUntil: 'domcontentloaded', timeout: 30_000 });
  if (action === 'web-open') {
    while (browser.isConnected() && context.pages().length) await delay(400);
    return { closed: true };
  }
  const target = checkedLocation(page);
  if (response?.status() === 401) throw new Error(expired);
  if (!response?.ok()) throw new Error('无法读取飞书网页，请检查链接和分享权限。');
  if (action === 'web-tasks') return readWebTasks(page);
  const isGrid = (address: URL) => /^\/(?:base|sheets)\//.test(address.pathname) || address.searchParams.has('table');
  if (isGrid(url) || isGrid(target)) return readWebGrid(page);
  const content = page.locator('[role="main"],main,.docx-editor,.bear-web-x-container,.editor-content').first();
  for (let i = 0; i < 24; i++) {
    const current = checkedLocation(page);
    if (isGrid(current) || (/^\/(wiki|share)\//.test(url.pathname) &&
        await page.locator('[role="grid"],[class*="bitable"],[data-testid*="bitable"]').count())) {
      return readWebGrid(page);
    }
    const text = (await content.innerText({ timeout: 500 }).catch(() => '')).trim();
    if (/扫码登录|请先登录|登录飞书|sign in to/i.test(text.slice(0, 120))) throw new Error(expired);
    if (/暂无访问权限|申请访问权限|无权访问/.test(text.slice(0, 120))) throw new Error('当前账号无权访问该飞书文档。');
    if (text && !/^(加载中|loading)[.。…\s]*$/i.test(text)) {
      if (text.length > 500_000) throw new Error('正文过长，请在网页版查看。');
      return { id: 'web', title: await page.title(), kind: 'web', fields: [], rows: [], content: text };
    }
    await delay(250);
  }
  throw new Error('没有可预览的网页正文。表格、画布等内容请在网页版查看。');
}

// No official CLI or app credentials are needed for the browser-only session.
// API credentials and website storage never substitute for one another.
export async function feishuWeb(action: string, args: string[], launch = launchDocumentBrowser,
  report = (event: object) => console.log(JSON.stringify(event))) {
  const dir = path.join(os.homedir(), '.config', 'quiteer-loom', 'secrets');
  const file = path.join(dir, 'feishu-web.json');
  const api = path.join(dir, 'feishu-session.json');
  const mode = args.indexOf('--mode');
  const method = mode < 0 ? '' : args[mode + 1];
  const start = action === 'login' && (method === 'web' || method === 'browser');
  const opening = action === 'web-open' || action === 'web-read' || action === 'web-tasks';
  if (!start && !opening && !(['status', 'logout'].includes(action) && fs.existsSync(file))) return;
  if (fs.lstatSync(dir, { throwIfNoEntry: false })?.isSymbolicLink()) throw new Error('飞书会话目录不可用。');
  if (action === 'logout') {
    editSession(file, () => fs.rmSync(file, { force: true }));
    return { loggedIn: false };
  }
  if (action === 'status') {
    try { feishuState(privateJson(file)); return webSession; }
    catch { return { loggedIn: false, authMode: 'web', error: expired }; }
  }
  if (opening) {
    const value = args.includes('--input') ? JSON.parse(fs.readFileSync(0, 'utf8')).url
      : args.includes('--url') ? args[args.indexOf('--url') + 1] : '';
    const url = typeof value === 'string' && location(action === 'web-tasks' && !value ? tasksHome : value);
    if (action === 'web-tasks') {
      if (!url || !(taskLocation(url) || /^\/messenger\/?$/.test(url.pathname))) throw new Error('飞书任务链接无效，请填写飞书网页版任务或清单地址。');
    } else if (!url || !/^\/(?:docx?|wiki|sheets|base|drive|share|mindnotes|slides|file|minutes)\//.test(url.pathname)) {
      throw new Error('请选择有效的飞书云文档、知识库或表格 HTTPS 链接。');
    }
    const state = feishuState(privateJson(file));
    const browser = await launch(action !== 'web-open');
    try { return await view(browser, state, url, action); }
    catch (err) {
      if (err instanceof Error && err.message === expired) {
        editSession(file, () => {
          const current = privateJson(file);
          if (current && JSON.stringify(current) === JSON.stringify(state)) atomicJson(file, { ...state, rejected: ['expired'] });
        });
      }
      throw err;
    } finally { await browser.close().catch(() => {}); }
  }
  if (method === 'web') {
    const saved = privateJson(api) as { authMode?: string; appId?: string; appSecret?: string } | undefined;
    if ((process.env.QUITEER_FEISHU_APP_ID && process.env.QUITEER_FEISHU_APP_SECRET) ||
      (saved?.authMode === 'oauth-qr' && saved.appId && saved.appSecret)) return;
  }
  const loginId = randomUUID().replaceAll('-', '');
  const marker = api + '.' + loginId + '.pending';
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  fs.writeFileSync(marker, '', { flag: 'wx', mode: 0o600 });
  const active = () => fs.existsSync(marker);
  let browser: Browser | undefined;
  const timer = setInterval(() => { if (!active()) void browser?.close().catch(() => {}); }, 250);
  try {
    if (args.includes('--progress')) report({ stage: 'browser', loginId });
    browser = await launch(false);
    const state = await login(browser, active);
    editSession(file, () => {
      if (!active()) throw new Error(cancelled);
      atomicJson(file, state);
    });
    return webSession;
  } catch (err) {
    if (!active() || (browser && !browser.isConnected())) throw new Error(cancelled);
    throw err;
  } finally {
    clearInterval(timer);
    fs.rmSync(marker, { force: true });
    await browser?.close().catch(() => {});
  }
}
