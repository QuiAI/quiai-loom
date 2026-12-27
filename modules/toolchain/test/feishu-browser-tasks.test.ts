import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { after, before, test, type TestContext } from 'node:test';
import { chromium, type Browser, type Page } from 'playwright-core';
import { readWebTasks } from '../src/cli/feishu-web-tasks.js';

const messenger = 'https://www.feishu.cn/messenger/';
const list = 'https://tasks.feishu.cn/tasklist/demo';
const row = `<div data-task-id="1"><input type="checkbox" checked>
  <a class="task-title" href="/task/1?token=private">发布检查</a>
  <time>明天</time><span class="assignee">负责人：小明</span>
  <button>完成</button></div>`;
const expected = { title: '发布检查', status: 'completed', assignee: '小明', due: '明天', url: 'https://tasks.feishu.cn/task/1' };
const enabled = process.env.LOOM_TEST_DOCUMENT_BROWSER === '1';
const browserTest = enabled ? test : test.skip;
let browser: Browser;
let home: string;
before(async () => {
  if (!enabled) return;
  home = await mkdtemp(path.join(os.tmpdir(), 'loom-web-tasks-'));
  const executablePath = process.env.QUITEER_BROWSER_PATH || process.env.CHROMIUM_PATH;
  browser = await chromium.launch({
    headless: true, executablePath,
    env: { HOME: home, USERPROFILE: home, TMPDIR: home, PATH: process.env.PATH || '' },
  });
});
after(async () => {
  await browser?.close();
  if (home) await rm(home, { recursive: true, force: true });
});

async function fixture(t: TestContext, url: string, html: string, other: Record<string, string> = {}) {
  const context = await browser.newContext({ serviceWorkers: 'block', acceptDownloads: false });
  t.after(() => context.close());
  const clicks: string[] = [];
  // Block anything outside the mock pages, including initial popup requests.
  await context.route('**/*', route => route.abort());
  await context.exposeFunction('recordClick', (id: string) => clicks.push(id));
  await context.addInitScript(`document.addEventListener('click', e => window.recordClick(e.target.id || 'unexpected'), true)`);
  const routes = new Map(Object.entries({ [url]: html, ...other }));
  const mock = (page: Page) => page.route('**/*', route => {
    const body = routes.get(route.request().url());
    return body === undefined ? route.abort() : route.fulfill({ contentType: 'text/html; charset=utf-8', body });
  });
  const page = await context.newPage();
  await mock(page);
  await page.goto(url);
  return { page, clicks, mock };
}

browserTest('only task sidebar navigation is clicked, including when tasks render in an iframe', async t => {
  const { page, clicks } = await fixture(t, messenger, `
    <div role="log"><nav><button>任务</button></nav><div class="task-list">${row}</div></div>
    <aside><button role="checkbox" aria-checked="false">任务</button>
      <a href="https://feishu.cn.invalid/tasks">任务</a><button aria-label="完成任务">任务</button>
      <button id="nav" onclick="document.querySelector('iframe').src='${list}'">任务</button></aside>
    <iframe></iframe>`, { [list]: row });
  const result = await readWebTasks(page);
  assert.deepEqual(result.tasks, [expected]);
  assert.match(result.warnings.join(''), /当前/);
  assert.deepEqual(clicks, ['nav']);
});

browserTest('reads a popup opened by the task sidebar, without inspecting unrelated tabs', async t => {
  const { page, clicks, mock } = await fixture(t, messenger,
    '<nav><button id="nav" onclick="window.open()">Tasks</button></nav>', { [list]: row });
  const ready = page.waitForEvent('popup', { timeout: 3000 }).then(async child => {
    await mock(child);
    await child.goto(list);
  });
  const [result] = await Promise.all([readWebTasks(page), ready]);
  assert.deepEqual(result.tasks, [expected]);
  assert.deepEqual(clicks, ['nav']);
});

browserTest('direct list keeps visible fields and unknown status, ignores hidden and external content', async t => {
  const { page, clicks } = await fixture(t, list, `
    <nav><button>任务</button></nav><div hidden>${row}</div>
    <div class="task-list">
      <div class="task-row"><span class="title">计划</span><span class="status">未完成</span>
        <span class="description">安排会议</span><button>完成</button></div>
      <li><a href="https://feishu.cn.invalid/task/1">确认</a></li>
      <div class="task-item"><button>完成</button></div>
    </div>`);
  const result = await readWebTasks(page);
  assert.deepEqual(result.tasks, [
    { title: '计划', status: 'open', description: '安排会议' }, { title: '确认', status: 'unknown' },
  ]);
  assert.match(result.warnings.join(''), /跳过/);
  assert.deepEqual(clicks, []);
});

browserTest('explicit empty state in a switched Messenger view is successful', async t => {
  const { page } = await fixture(t, messenger, `<nav><button onclick="document.querySelector('main').hidden=false">任务</button></nav>
    <main class="task-list" hidden><p>暂无任务</p></main>`);
  const result = await readWebTasks(page);
  assert.deepEqual(result.tasks, []);
  assert.ok(result.warnings.length);
});

browserTest('login redirect and permission denial take precedence over stale rows and omit private URLs', async t => {
  const entry = 'https://tasks.feishu.cn/tasks';
  const login = 'https://accounts.feishu.cn/login?token=secret';
  const { page } = await fixture(t, messenger, `<nav><a href="${entry}">任务</a></nav>`,
    { [entry]: `<script>location.replace('${login}')</script>`, [login]: '请先登录' });
  await assert.rejects(readWebTasks(page), { message: '飞书网页会话已失效，请重新登录。' });
  const denied = await fixture(t, list, '<main>暂无访问权限</main>' + row);
  await assert.rejects(readWebTasks(denied.page), { message: '飞书当前账号无权访问该任务清单。' });
});

browserTest('ordinary IM, message task cards and fake empty text cannot be read as tasks', async t => {
  const { page, clicks } = await fixture(t, messenger, `
    <main role="log"><button>任务</button><div class="task-list">${row}</div>暂无任务</main>
    <aside><button aria-pressed="false">任务</button></aside>
    <iframe src="${list}"></iframe>`, { [list]: row });
  await assert.rejects(readWebTasks(page), { message: /^飞书未找到可读取的任务列表/ });
  assert.deepEqual(clicks, []);
});

browserTest('visible task iframe login is reported even with a task card in chat', async t => {
  const login = 'https://accounts.feishu.cn/login?token=secret';
  const { page, clicks } = await fixture(t, messenger, `
    <aside><a href="/tasks/complete">任务</a><button aria-current="page">任务</button></aside>
    <section data-message-id="mock"><iframe src="${list}"></iframe></section>
    <iframe src="${login}"></iframe>`, { [list]: row, [login]: '登录飞书' });
  await assert.rejects(readWebTasks(page), { message: '飞书网页会话已失效，请重新登录。' });
  assert.deepEqual(clicks, []);
});

browserTest('task table uses visible column labels and leaves selection checkboxes untouched', async t => {
  const { page, clicks } = await fixture(t, list, `<table class="task-list">
    <thead><tr><th>选择</th><th>负责人</th><th>任务名称</th><th>截止日期</th><th>状态</th></tr></thead>
    <tbody><tr><td><input type="checkbox" aria-label="选择"></td><td>小林</td>
      <td>确认方案</td><td>周五</td><td>已完成</td></tr></tbody></table>`);
  assert.deepEqual((await readWebTasks(page)).tasks, [
    { title: '确认方案', status: 'completed', due: '周五', assignee: '小林' },
  ]);
  assert.deepEqual(clicks, []);
});

browserTest('sidebar list links work and visible loading failures override stale and hidden states', async t => {
  const { page, clicks } = await fixture(t, messenger, `<nav><a id="nav" href="${list}">任务</a></nav>`,
    { [list]: '<div hidden>无权访问</div><div class="task-item">核对清单</div>' });
  assert.deepEqual((await readWebTasks(page)).tasks, [{ title: '核对清单', status: 'unknown' }]);
  assert.deepEqual(clicks, ['nav']);
  const failed = await fixture(t, list, '<div>加载失败，请重试</div><p>暂无任务</p>' + row);
  await assert.rejects(readWebTasks(failed.page), { message: /^飞书未找到可读取的任务列表/ });
});
