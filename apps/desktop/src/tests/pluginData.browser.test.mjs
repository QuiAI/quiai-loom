import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { chromium } from 'playwright-core';
import { preview } from 'vite';
import { PluginMarket } from '../../../../modules/toolchain/dist/plugins/market.js';
import { ShadowWorkspace } from '../../../../modules/toolchain/dist/workspace/shadow-workspace.js';

test('dedicated pages read issues and local SQLite, with project-scoped todo creation', async t => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'desktop-data-'));
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  const root = path.join(base, 'project');
  fs.mkdirSync(root);
  const market = new PluginMarket(new ShadowWorkspace(root, path.join(base, 'cache')), path.join(base, 'settings'));
  for (const id of ['dbhub', 'sentry-observability']) market.runtime.enable(id, true);
  const server = await preview({ root: 'apps/desktop', configFile: false, preview: { host: '127.0.0.1', port: 0 } });
  t.after(() => server.close());
  const browser = await chromium.launch({ executablePath: process.env.QUITEER_BROWSER_PATH });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 900, height: 580 } });
  page.setDefaultTimeout(9000);
  const errors = [], todos = [], requests = [];
  const opened = [];
  let configured = false;
  let offline = false;
  const issue = { id: '34', title: '加载失败', project: 'web', level: 'error', count: 16,
    lastSeen: '2026-12-10T18:00:00Z', url: 'https://example.org/issues/34' };
  page.on('pageerror', e => errors.push(e.message));
  await page.exposeFunction('desktopInvoke', async (command, args) => {
    if (['plugin_list','plugin_status'].includes(command)) return market.command({ command });
    if (command === 'open_source_url') { opened.push(args.url); return; }
    if (command === 'plugin_config_get') return market.command({ command, id: args.id });
    if (command === 'plugin_data') {
      assert.equal(args.projectRoot, root);
      if (offline) return { ok: false };
      if (args.id === 'dbhub') return market.desktopData(args.id, args.input);
      const input = args.input;
      requests.push(input);
      if (input.action === 'settings') return { ok: true, result: { configured } };
      if (input.action === 'issue') return { ok: true, result: { stack: 'parse · main.ts · 23', environment: 'prod' } };
      if (input.action === 'save') configured = true;
      return { ok: true, result: { issues: [issue] } };
    }
    if (command === 'create_todo') {
      todos.push(args);
      return JSON.stringify({ ok: true, result: { id: 'created' } });
    }
    if (command === 'read_workspaces_registry') return JSON.stringify([{ id: 'test', name: 'Test', path: root, sources: [] }]);
    if (command === 'take_main_navigation') return null;
    if (command === 'list_installed_skills') return '[]';
    return '{}';
  });
  await page.addInitScript(() => { window.__TAURI_INTERNALS__ = { transformCallback: () => 1, invoke: window.desktopInvoke }; });
  await page.goto(server.resolvedUrls.local[0] + '?project=' + encodeURIComponent(root));
  const button = name => page.getByRole('button', { name, exact: true });
  const field = name => page.getByLabel(name, { exact: true });
  const enter = async name => {
    await page.keyboard.press('Control+k');
    const search = page.getByRole('combobox', { name: '搜索命令' });
    await search.fill(name);
    await search.press('Enter');
  };
  await page.getByRole('heading', { name: '待办队列' }).waitFor();
  await button('展开侧栏').click();
  await button('工具').click();
  await page.locator('.tool-entry').getByText('Sentry', { exact: true }).waitFor();
  await enter('Sentry');
  for (const [key, value] of Object.entries({ 根地址: 'https://example.org', 组织标识: 'org', 项目标识: 'web', '只读 Token': 'test', 默认环境: 'prod' })) {
    await field(key).fill(value);
  }
  await button('去获取').click();
  assert.deepEqual(opened, ['https://sentry.io/settings/account/api/auth-tokens/']);
  await button('测试并保存').click();
  await button(issue.title).waitFor();
  assert.equal(await field('只读 Token').count(), 0);
  assert.match(await page.locator('article').innerText(), /错误[\s\S]*16 次/);
  await field('搜索异常').fill('不匹配');
  await page.getByText(/没有符合条件/).waitFor();
  await field('搜索异常').fill('');
  await field('时间范围').click();
  await page.getByRole('option', { name: '近 24 小时' }).click();
  await field('环境').fill('stage');
  await button('刷新').click();
  await button(issue.title).waitFor();
  assert.equal(requests.at(-1).period, '24h');
  assert.equal(requests.at(-1).environment, 'stage');
  await button(issue.title).click();
  await page.getByText(/main.ts/).waitFor();
  await button('查看来源 ↗').waitFor();
  await button('转成待办').click();
  await button('已转成待办').waitFor();
  assert.equal(todos.length, 1);
  assert.equal(todos[0].projectRoot, root);
  assert.equal(todos[0].title, issue.title);
  for (const text of ['prod', issue.url, 'main.ts']) assert.ok(todos[0].note.includes(text));
  await button('连接设置').click();
  assert.equal(await field('只读 Token').inputValue(), '');
  await button('取消').click();

  await button('工具').click();
  await page.getByRole('button', { name: /^全部插件/ }).click();
  await page.getByRole('combobox', { name: '插件管理范围' }).click();
  await page.getByRole('option', { name: 'Test', exact: true }).click();
  await page.locator('.marketplace-card').filter({ hasText: 'DBHub' }).getByRole('button', { name: '插件详情' }).click();
  const dsn = name => {
    const file = path.join(base, name + '.sqlite');
    const db = new DatabaseSync(file);
    db.exec('CREATE TABLE ' + name + ' (id INTEGER PRIMARY KEY, label TEXT)');
    for (let i = 0; i < 25; i++) db.prepare('INSERT INTO ' + name + ' VALUES (?,?)').run(i, name + i);
    db.close();
    return 'sqlite:///' + file.replaceAll('\\', '/');
  };
  const input = field('数据库连接串（DSN）');
  assert.match(await input.getAttribute('placeholder'), /sqlite:.*postgresql:/);
  await input.fill('invalid');
  await button('测试连接').click();
  await page.getByText(/连接失败，请检查连接串/).waitFor();
  const orders = dsn('orders');
  await input.fill(orders);
  await button('测试连接').click();
  await page.getByText(/连接成功，读取到 1 张表/).waitFor();
  await button('进入数据页').click();
  await field('连接串').fill(orders);
  await button('测试并保存').click();
  await page.getByText('只读模式').waitFor();
  await button('main.orders').click();
  const samples = page.getByRole('table', { name: '只读样例' });
  await samples.waitFor();
  assert.equal(await samples.locator('tbody tr').count(), 20);
  assert.match(await page.getByRole('table', { name: '字段结构' }).innerText(), /INTEGER/);
  await field('搜索数据表').fill('unknown');
  await page.getByText('没有匹配的数据表').waitFor();
  await button('连接设置').click();
  await button('添加连接').click();
  await field('连接名称').fill('第二库');
  await field('连接串').fill(dsn('products'));
  await field('Schema 筛选').fill('main');
  await button('测试并保存').click();
  await button('main.products').waitFor();
  assert.equal(await samples.count(), 0);
  await field('当前连接').click();
  await page.getByRole('option', { name: '默认连接' }).click();
  await button('main.orders').waitFor();
  const writer = new DatabaseSync(path.join(base, 'orders.sqlite'));
  try {
    writer.exec("PRAGMA journal_mode=WAL; INSERT INTO orders VALUES (26, 'pending')");
    await button('刷新').click();
    await page.getByText(/SQLite WAL.*一致快照.*checkpoint/).waitFor();
    assert.ok(!(await page.locator('body').innerText()).includes('orders.sqlite'));
  } finally { writer.close(); }
  await button('重试').click();
  await button('main.orders').waitFor();
  offline = true;
  await button('刷新').click();
  await page.getByText(/无法读取数据库/).waitFor();
  offline = false;
  await button('重试').click();
  await button('main.orders').waitFor();
  assert.deepEqual(errors, []);
  assert.deepEqual(fs.readdirSync(root), []);
});
