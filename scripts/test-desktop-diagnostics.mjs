// Same Playwright/Chromium setup and frontend build as test-desktop-todos.mjs.
import assert from 'node:assert/strict';
import { readFile, mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { preview } from 'vite';
import { ShadowToolchainDaemon } from '../modules/toolchain/dist/daemon/daemon.js';
import { IpcClient } from '../modules/toolchain/dist/ipc/client.js';

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
test('desktop distinguishes verified clean, offline, failed engines and recovery over live IPC',
  { timeout: 85_000 }, async t => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'loom-diag-ui-'));
    const project = path.join(root, 'project');
    await mkdir(project);
    await writeFile(path.join(project, 'tsconfig.json'), '{"include":["index.ts"]}');
    await writeFile(path.join(project, 'index.ts'), 'export const n: number = 1;\n');
    const missing = path.join(root, 'missing-binary');
    const start = async broken => {
      const daemon = new ShadowToolchainDaemon({
        projectRoot: project, cacheBaseDir: path.join(root, 'cache'), enableWatcher: false,
        oxlintBinary: broken ? missing : undefined,
        ts7Binary: missing,
        vueTscBinary: broken ? missing : path.resolve('node_modules/typescript/lib/tsc.js'),
      });
      await daemon.start();
      return daemon;
    };
    let daemon = await start(false);
    t.after(async () => { await daemon.stop(); await rm(root, { recursive: true, force: true, maxRetries: 6, retryDelay: 100 }); });
    const ipc = new IpcClient(daemon.workspace.paths.socketPath);
    const server = await preview({ root: 'apps/desktop', preview: { host: '127.0.0.1', port: 0 } });
    t.after(() => server.close());
    const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
    t.after(() => browser.close());
    const page = await browser.newPage();
    page.setDefaultTimeout(12_000);
    const notices = [];
    const manifest = JSON.parse(await readFile('modules/plugins/frontend-diagnostics/plugin.json', 'utf8'));
    await page.exposeFunction('nativeInvoke', async (cmd, args) => {
      if (cmd === 'plugin_list') return { ok: true, result: [{ manifest, enabled: true, recommended: true, matchedStacks: ['frontend-diagnostics'], doctor: null }] };
      if (cmd === 'plugin_status') return { ok: true, result: { plugins: [{ id: manifest.id, status: 'running', runtimeMode: manifest.runtimeMode,
        cachePath: '', cacheBytes: 0, lastLatencyMs: null, p50LatencyMs: null }], recentInvocations: [],
        kpis: { total: 1, running: 1, idle: 0, degraded: 0, circuit_open: 0, disabled: 0, cacheBytes: 0 } } };
      const methods = { query_daemon_health: 'health', query_diagnostics: 'get_diagnostics',
        query_telemetry: 'get_telemetry', trigger_lint: 'trigger_lint', query_todos: 'list_todos' };
      if (cmd in methods) {
        assert.equal(args.projectRoot, project);
        const result = await ipc.call(methods[cmd], { caller: 'desktop' });
        return JSON.stringify({ ok: true, result });
      }
      if (cmd === 'update_tray_status') notices.push(args.statusText);
      if (cmd === 'send_desktop_notification') notices.push(args.body);
      if (cmd === 'read_workspaces_registry') return JSON.stringify([{id:'qa',name:'QA',path:project,sources:[]}]);
      if (cmd === 'list_installed_skills') return '[]';
      if (cmd === 'take_main_navigation') return null;
      return '{}';
    });
    await page.addInitScript(() => { window.__TAURI_INTERNALS__ = { transformCallback: () => 1, invoke: window.nativeInvoke }; });
    await page.goto(server.resolvedUrls.local[0] + '?project=' + encodeURIComponent(project));
    const nav = label => page.getByRole('navigation').getByRole('button', { name: label, exact: true });
    await nav('工具').click();
    await page.getByRole('button', { name: '管理后台工具' }).click();
    await page.locator('.marketplace-card').getByRole('button', { name: '插件详情' }).click();
    const diagnostics = page.locator('.diagnostics-page');
    const title = diagnostics.locator('header p');
    await title.filter({ hasText: '诊断已就绪' }).waitFor();
    await diagnostics.getByText('当前没有诊断问题').waitFor();
    await daemon.stop();
    await page.locator('.service-warning').waitFor();
    assert.doesNotMatch(await diagnostics.innerText(), /诊断已就绪|当前没有诊断问题/);
    await writeFile(path.join(project, 'index.ts'), 'export const n: number = "oops";\n');
    daemon = await start(true);
    await page.locator('.service-warning').getByRole('button', { name: '重新连接' }).click();
    await title.filter({ hasText: /暂不可用|扫描未完成/ }).waitFor();
    assert.doesNotMatch(await diagnostics.innerText(), /ENOENT|missing-binary/);
    notices.length = 0;
    await diagnostics.getByRole('button', { name: '立即扫描' }).click();
    await title.filter({ hasText: '扫描未完成' }).waitFor();
    assert.doesNotMatch(notices.join('\n'), /扫描完成|错误已清零|可验收/);
    await nav('工作台').click();
    await page.locator('.tool').filter({ hasText: '扫描未完成' }).waitFor();
    await daemon.stop();
    daemon = await start(false);
    await nav('工具').click();
    await page.getByRole('button', { name: '管理后台工具' }).click();
    await page.locator('.marketplace-card').getByRole('button', { name: '插件详情' }).click();
    await diagnostics.getByText('高级与技术详情').click();
    await diagnostics.getByRole('button', { name: '重新同步' }).click();
    await diagnostics.getByText(/TS2322/).first().waitFor();
    await writeFile(path.join(project, 'index.ts'), 'export const n: number = 1;\n');
    await title.filter({ hasText: '诊断已就绪' }).waitFor();
    await diagnostics.getByText('当前没有诊断问题').waitFor();
  });

test('main-window close explains the tray before requesting a native hide', async t => {
  const server = await preview({ root: 'apps/desktop', preview: { host: '127.0.0.1', port: 0 } });
  t.after(() => server.close());
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
  t.after(() => browser.close());
  const page = await browser.newPage();
  await page.addInitScript(() => {
    const callbacks = [];
    const events = new Map();
    window.hideCalls = 0;
    window.mainClose = () => events.get('tray://confirm-hide')?.();
    window.__TAURI_INTERNALS__ = {
      transformCallback(fn) { callbacks.push(fn); return callbacks.length - 1; },
      async invoke(cmd, args) {
        if (cmd === 'plugin:event|listen') {
          if (args.event === 'tray://confirm-hide' && args.target.label !== 'main') throw Error('wrong target');
          events.set(args.event, callbacks[args.handler]);
          return args.handler;
        }
        if (cmd === 'hide_main_to_tray') ++window.hideCalls;
        if (cmd === 'read_workspaces_registry') return '[]';
        if (cmd === 'run_startup_self_check') return '{"ok":true,"items":[]}';
        return '{}';
      },
    };
  });
  await page.goto(server.resolvedUrls.local[0], { waitUntil: 'networkidle' });
  await page.evaluate(() => window.mainClose());
  const dialog = page.getByRole('alertdialog');
  await dialog.getByText(/打开主工作台.*退出 Quiteer Loom/).waitFor();
  await dialog.getByRole('button', { name: '留在工作台' }).click();
  assert.equal(await page.evaluate(() => window.hideCalls), 0);
  await page.evaluate(() => window.mainClose());
  await dialog.getByRole('button', { name: '收进托盘' }).click();
  await dialog.waitFor({ state: 'hidden' });
  assert.equal(await page.evaluate(() => window.hideCalls), 1);
});

test('overview only reports startup checks returned by the native bridge', async t => {
  const server = await preview({ root: 'apps/desktop', preview: { host: '127.0.0.1', port: 0 } });
  t.after(() => server.close());
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
  t.after(() => browser.close());
  const page = await browser.newPage();
  await page.goto(server.resolvedUrls.local[0], { waitUntil: 'networkidle' });
  assert.equal(await page.locator('.startup-check').count(), 0);
  await page.addInitScript(() => {
    let attempts = 0;
    window.__TAURI_INTERNALS__ = {
      transformCallback() { return 0; },
      async invoke(command) {
        if (command === 'run_startup_self_check') {
          if (++attempts === 1) throw new Error('IPC unavailable');
          return JSON.stringify({ ok: true, items: [{ id: 'cli', label: 'CLI', ok: true, detail: '就绪' }] });
        }
        if (command === 'read_workspaces_registry') return '[]';
        return '{}';
      },
    };
  });
  await page.goto(server.resolvedUrls.local[0] + '?project=%2Ffixture');
  await page.getByRole('alert').filter({ hasText: '无法读取本机运行环境' }).waitFor();
  await page.getByText('查看技术详情').click();
  await page.getByText(/IPC unavailable/).first().waitFor();
  assert.equal(await page.getByText('启动自检通过', { exact: false }).count(), 0);
  await page.getByRole('button', { name: '重新自检' }).click();
  await page.getByText('1/1 项通过', { exact: true }).waitFor();
});
