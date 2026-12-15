import assert from 'node:assert/strict';
import { test } from 'node:test';
import { chromium } from 'playwright-core';
import { preview } from 'vite';

test('opening a saved Lanhu source only reads local state and does not replay a past failure', { timeout: 45_000 }, async t => {
  const server = await preview({ root: 'apps/desktop', configFile: false, preview: { host: '127.0.0.1', port: 0 } });
  t.after(() => new Promise(resolve => server.httpServer.close(resolve)));
  const browser = await chromium.launch({ executablePath: process.env.QUITEER_BROWSER_PATH });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 1180, height: 880 } });
  page.setDefaultTimeout(6000);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.addInitScript(() => localStorage.setItem('quiteer-loom:workspaces', JSON.stringify([{
    id: 'fixture', name: '资料项目', path: 'C:/fixtures/catalog',
    sources: [{ kind: 'lanhu', alias: 'proto', label: '原型资料', url: 'https://example.invalid/catalog',
      pluginId: 'quiteer-plugin-lanhu', releaseVersion: 'v1' }],
  }])));
  await page.goto('http://127.0.0.1:' + server.httpServer.address().port + '/?project=C%3A%2Ffixtures%2Fcatalog');
  const nav = page.getByRole('navigation', { name: '工作台主导航' });
  await nav.getByRole('button', { name: '资料', exact: true }).click();
  await page.getByRole('button', { name: '蓝湖原型', exact: true }).click();
  const open = page.getByRole('button', { name: '查看目录', exact: true });
  await open.waitFor();
  const screenshotPath = ['C:', 'fixtures', '.cache', 'plugins', 'lanhu-design', 'a'.repeat(64), 'pages', 'b'.repeat(64), 'screenshot.png'].join('\\');
  await page.evaluate(screenshotPath => {
    navigator.clipboard.writeText = async value => { window.copied = value; };
    const pages = ['移动端 / 首页', '移动端 / 详情', '移动端 / 设置'].map((title, i) => ({ title, url: 'https://example.invalid/' + i, syncedAt: i ? undefined : 1234 }));
    const failedPages = [
      { ...pages[1], reason: 'page.goto: Target page, context or browser has been closed' },

    ];
    Object.assign(pages[2], { syncedAt: 2345, blank: true, blankConfirmedBy: 'user', charCount: 0 });
    pages[0].origin = 'harness';
    const catalog = { pages, selectedUrls: [pages[0].url], failedPages,
      history: [{title: '旧版 / 已移动', url: 'https://example.invalid/moved', syncedAt: 77, stale: true}] };
    window.catalogCalls = [];
    window.__TAURI_INTERNALS__ = {
      async invoke(command, { action, pageUrl, schedule } = {}) {
        if (!['workspace_document_login', 'manage_lanhu_catalog', 'pull_workspace_source'].includes(command)) return [];
        window.catalogCalls.push([command, action]);
        if (action === 'status') return JSON.stringify({ result: { compactText: '未保存登录' } });
        if (action === 'schedule') {
          window.plan = { ...schedule, nextRunAt: Date.now() + schedule.minutes * 60000 };
          return JSON.stringify({ result: { schedule: window.plan, compactText: '已保存' } });
        }
        if (action === 'get') return JSON.stringify({ result: {
          schedule: window.plan,
          syncBlocked: window.paused ? 'circuit_open' : undefined,
          catalog,
          queue: { running: false, lastError: '上一次失败', failedPages: [failedPages[0]] },
        } });
        if (action === 'page' && pageUrl === pages[2].url) {
          return JSON.stringify({ result: { page: { ...pages[2], body: '' } } });
        }
        if (action === 'page') return JSON.stringify({ result: { page: {
          ...pages[0], body: '本地缓存正文',
          screenshot: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
          screenshotPath: window.paused ? undefined : screenshotPath,
        } } });
        return JSON.stringify({ error: { message: '本次同步失败' } });
      },
    };
  }, screenshotPath);
  await open.click();
  const panel = page.getByRole('region', { name: '蓝湖原型工作区' });
  await panel.getByText('本地缓存正文', { exact: true }).waitFor();
  const previewPane = panel.getByRole('region', { name: '原型缓存预览' });
  await previewPane.getByText(/Harness 拉取/).waitFor();
  await previewPane.getByRole('img', { name: '蓝湖原型截图' }).waitFor();
  await previewPane.getByRole('button', { name: '刷新当前页' }).waitFor();
  const copyPath = previewPane.getByRole('button', { name: '复制本地截图路径' });
  assert.equal((await copyPath.innerText()).trim(), '复制路径');
  assert.equal((await previewPane.innerText()).includes(screenshotPath), false);
  assert.ok(await previewPane.getByRole('button', { name: '打开原页' }).isVisible());
  assert.ok(await previewPane.getByRole('button', { name: '复制缓存正文' }).isVisible());
  await copyPath.click();
  assert.equal(await page.evaluate(() => window.copied), screenshotPath);
  await panel.getByRole('button', { name: '重试未完成页 (1)' }).waitFor();
  assert.equal(await panel.getByRole('alert').count(), 0);
  assert.deepEqual(await page.evaluate(() => window.catalogCalls), [
    ['workspace_document_login', 'status'], ['manage_lanhu_catalog', 'get'], ['manage_lanhu_catalog', 'page'],
  ]);
  await panel.getByRole('button', { name: '同步目录' }).click();
  await panel.getByRole('alert').filter({ hasText: '本次同步失败' }).waitFor();
  assert.deepEqual(await page.evaluate(() => window.catalogCalls.slice(3)), [['manage_lanhu_catalog', 'sync']]);
  assert.ok(await panel.getByText('本地缓存正文', { exact: true }).isVisible());
  const schedule = page.getByRole('form', { name: '定时拉取设置' });
  await panel.getByRole('button', { name: '定时拉取：关' }).click();
  await schedule.getByRole('switch').click();
  const save = schedule.getByRole('button', { name: '保存计划' });
  const minutes = schedule.getByLabel('自定义分钟');
  await minutes.fill('9');
  await schedule.getByText(/最低 10 分钟/).waitFor();
  assert.ok(await save.isDisabled());
  await schedule.getByText('30 分钟', { exact: true }).click();
  assert.equal(await minutes.inputValue(), '30');
  await minutes.fill('17');
  await save.click();
  await panel.getByText(/下次计划/).waitFor();
  assert.equal(await page.evaluate(() => window.plan.minutes), 17);
  await panel.getByRole('button', { name: '定时拉取：每 17 分钟' }).click();
  await schedule.getByRole('switch').click();
  await save.click();
  await panel.getByRole('button', { name: '定时拉取：关' }).waitFor();
  assert.equal(await page.evaluate(() => window.plan.enabled), false);
  await panel.getByRole('button', { name: '收起来源' }).click();
  await page.evaluate(() => { window.paused = true; });
  await open.click();
  await panel.getByText('本地缓存正文', { exact: true }).waitFor();
  await panel.getByText(/仅查看本地资料/).waitFor();
  assert.equal(await copyPath.count(), 0);
  assert.equal(await panel.getByRole('alert').count(), 0);
  assert.equal(await panel.getByRole('button', { name: /同步目录|重试未完成页|拉取所选|刷新所选/ }).count(), 0);
  assert.deepEqual(await page.evaluate(() => window.catalogCalls.slice(6).map(([, action]) => action)), ['status', 'get', 'page']);
  const tree = panel.getByRole('region', { name: '原型目录树' });
  const collapse = tree.getByRole('button', { name: '收起目录' });
  const hitBox = await collapse.boundingBox();
  assert.ok(hitBox.width >= 24 && hitBox.height >= 24);
  assert.ok((await collapse.locator('svg').boundingBox()).width >= 16);
  const settings = tree.getByRole('button', { name: '设置', exact: true });
  await collapse.click();
  await settings.waitFor({ state: 'hidden' });
  await tree.getByRole('button', { name: '展开目录' }).press('Enter');
  await settings.waitFor();
  await tree.getByText(/勾选 1 页/).waitFor();
  const mark = previewPane.getByRole('button', { name: '确认为空白页' });
  assert.equal(await mark.count(), 0);
  await tree.getByRole('button', { name: '详情', exact: true }).click();
  assert.equal(await mark.count(), 0);
  await tree.getByRole('button', { name: '全选', exact: true }).click();
  await settings.click();
  await previewPane.getByText('此页为空', { exact: true }).waitFor();
  assert.equal(await mark.count(), 0);
  assert.equal(await panel.getByText(/人工确认|确认标记/).count(), 0);
  assert.equal(await page.evaluate(() => window.catalogCalls.some(([, action]) => action === 'confirm-blank')), false);
  await tree.getByLabel('筛选蓝湖目录').fill('不存在的目录');
  await previewPane.getByText('选择目录中的页面查看本地缓存').waitFor();
  await tree.getByLabel('筛选蓝湖目录').fill('首页');
  await previewPane.getByText('本地缓存正文', { exact: true }).waitFor();
  assert.deepEqual(errors, []);
});
