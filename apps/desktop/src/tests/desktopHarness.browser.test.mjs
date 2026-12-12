import assert from 'node:assert/strict';
import { test } from 'node:test';
import { promisify } from 'node:util';
import { execFile } from 'node:child_process';
import { mkdtemp, mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright-core';
import { preview } from 'vite';

test('desktop checks, connects and retries only unresolved tools through the real configuration writer', async t => {
  const home = await mkdtemp(path.join(os.tmpdir(), 'loom-connect-'));
  t.after(() => rm(home, { recursive: true, force: true }));
  const root = path.join(home, 'project');
  const cursor = path.join(home, '.cursor/mcp.json');
  const env = { ...process.env, HOME: home, USERPROFILE: home, CODEX_HOME: path.join(home, '.codex'),
    CLAUDE_CONFIG_DIR: path.join(home, '.claude'), DSH_HOME: path.join(home, '.dsh'), SHADOW_TOOLCHAIN_CACHE_DIR: path.join(home, 'cache') };
  await Promise.all([root, env.CODEX_HOME, path.dirname(cursor)].map(dir => mkdir(dir)));
  const personal = '{"mcpServers":{"shadow-toolchain":{"command":"mine"}}}';
  await writeFile(cursor, personal);
  const server = await preview({ root: 'apps/desktop', configFile: false, preview: { host: '127.0.0.1', port: 0 } });
  t.after(() => server.close());
  const browser = await chromium.launch({ executablePath: process.env.QUITEER_BROWSER_PATH });
  t.after(() => browser.close());
  const page = await browser.newPage();
  page.setDefaultTimeout(10000);
  await page.goto(server.resolvedUrls.local[0] + '?project=' + encodeURIComponent(root));
  const navigation = page.getByRole('navigation', { name: '工作台主导航' });
  const open = name => navigation.getByRole('button', { name, exact: true }).click();
  await navigation.waitFor();
  const actions = [];
  await page.exposeFunction('desktopInvoke', async (command, args) => {
    if (command === 'detect_installed_agents') return JSON.stringify({ codex: true, cursor: true });
    if (command !== 'configure_harness') return '{}';
    assert.equal(args.project, root);
    actions.push(args.action);
    return (await promisify(execFile)(process.execPath, ['modules/toolchain/dist/cli/desktop-harness.js',
      args.action, root, process.execPath, args.disabled, JSON.stringify({ codex: true, cursor: true })], { env })).stdout;
  });
  await page.evaluate(() => { window.__TAURI_INTERNALS__ = { invoke: window.desktopInvoke }; });
  await open('工具');
  await page.getByRole('button', { name: 'AI 接入与技能' }).click();
  await page.getByRole('button', { name: '一键接入已安装工具' }).click();
  const summary = page.locator('.loom-ai p[role=status]');
  await summary.filter({ hasText: '已接入 1 个工具，1 个保留了你的个人配置' }).waitFor();
  assert.equal(await readFile(cursor, 'utf8'), personal);
  const card = page.locator('.loom-client-card').filter({ hasText: 'Cursor' });
  await card.getByText(/已有个人配置/).waitFor();
  await writeFile(cursor, '{}');
  await card.getByRole('button', { name: '重试同步' }).click();
  await summary.filter({ hasText: '已接入 2 个工具' }).waitFor();
  await open('工作台');
  await page.getByRole('button', { name: '重新检查接入' }).click();
  await page.locator('.tool').filter({ hasText: '已接入 2 个工具' }).waitFor();
  // A file removed outside Loom makes the client pending again on the next check.
  await rm(cursor);
  await page.getByRole('button', { name: '重新检查接入' }).click();
  await page.getByRole('button', { name: '一键接入已安装工具' }).click();
  await page.locator('.tool').filter({ hasText: '已接入 2 个工具' }).waitFor();
  assert.ok(JSON.parse(await readFile(cursor, 'utf8')).mcpServers['shadow-toolchain']);
  assert.deepEqual(actions, ['status', 'on', 'sync', 'status', 'status', 'sync']);
  assert.deepEqual(await readdir(root), []);
});
