// Offline component fixture. No preview server, desktop build or real daemon.
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { build } from 'esbuild';
import { chromium } from 'playwright-core';

test('source login, recovery, refresh failure and confirmed logout', async t => {
  const home = mkdtempSync(path.join(tmpdir(), 'loom-source-login-'));
  let browser;
  t.after(async () => {
    // Chrome may hold GPU cache files under the isolated Windows profile.
    await browser?.close();
    rmSync(home, { recursive: true, force: true, maxRetries: 3 });
  });
  // Chrome resolves the default profile under Local AppData before it accepts
  // Playwright's separate debugging profile. Keep both inside the test setup.
  if (process.platform === 'win32') {
    mkdirSync(path.join(home, 'AppData', 'Local'), { recursive: true });
  }
  const desktop = path.resolve('apps/desktop');
  const result = await build({
    absWorkingDir: desktop, write: false, bundle: true, jsx: 'automatic',
    alias: { react: path.join(desktop, 'node_modules/react'), 'react-dom': path.join(desktop, 'node_modules/react-dom') },
    define: { 'process.env.NODE_ENV': '"production"' },
    stdin: { loader: 'tsx', resolveDir: desktop, contents: `
      import { createRoot } from 'react-dom/client';
      import { SourceWorkbench } from './src/pages/SourceWorkbench';
      const root = createRoot(document.getElementById('root'));
      window.show = (section, projectRoot) => root.render(
        <SourceWorkbench key={section + projectRoot} section={section} projectRoot={projectRoot} />);
    ` },
  });
  browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_PATH,
    env: { HOME: home, USERPROFILE: home, TMPDIR: home, PATH: process.env.PATH },
  });
  const page = await browser.newPage({ offline: true });
  page.setDefaultTimeout(3500);
  const project = path.join(home, 'fixture');
  let status = '未保存登录';
  let fail = false;
  let paused = true;
  let minutes = 30;
  let latest = '网络不可用，稍后重试';
  const actions = [];
  const sources = ['mastergo', 'lanhu', 'api-doc', 'scenario'].map(kind => ({
    kind, alias: kind, label: kind, url: 'https://' + kind + '.invalid/design',
  }));
  await page.exposeFunction('fixture', (cmd, args) => {
    const ok = result => JSON.stringify({ ok: true, result });
    if (cmd === 'query_sources') return ok({ sources });
    const global = cmd === 'global_sources';
    const params = global ? JSON.parse(args.requestJson) : args;
    if (global && params.action === 'list') return ok({ entries: [{ id: 'test', revision: 7, source: sources[3] }] });
    if (global) {
      assert.equal(params.id, 'test');
      assert.equal(params.revision, 7);
    } else assert.equal(args.projectRoot, project);
    const op = global ? params.op : cmd === 'pull_workspace_source' ? (args.refresh ? 'refresh' : 'read') : args.action;
    actions.push(op);
    if (op === 'resume-schedules') paused = false;
    if (op === 'schedule') minutes = params.schedule.minutes;
    if (op === 'get' || op === 'schedule') return ok({ compactText: '', syncBlocked: paused ? 'disabled' : undefined,
      catalog: null, schedule: { enabled: true, minutes, paused, lastAttemptAt: 10000, lastSyncAt: 9000,
        nextRunAt: Date.now() + minutes * 60000, message: latest } });
    if (op === 'start') status = '等待完成登录';
    if (op === 'finish') status = '已保存本机登录';
    if (op === 'forget') {
      if (global) assert.equal(params.confirmed, true);
      status = '未保存登录';
    }
    if (op === 'read' || op === 'refresh') {
      if (fail) return JSON.stringify({ ok: false, error: { message: '需要登录 token=fake-sensitive' } });
      return ok({ compactText: op === 'refresh' ? '刷新后的正文' : '初始正文' });
    }
    return ok({ compactText: status });
  });
  await page.setContent('<div id="root"></div>');
  await page.evaluate(() => { window.__TAURI_INTERNALS__ = { invoke: window.fixture }; });
  await page.addScriptTag({ content: result.outputFiles[0].text });
  const show = (section, root = project) => page.evaluate(([section, root]) => window.show(section, root), [section, root]);
  const visible = text => page.getByText(text, { exact: true }).first().waitFor();
  const button = name => page.getByRole('button', { name, exact: true });
  await show('mastergo');
  await visible('初始正文');
  await button('打开登录窗口').click();
  await visible('等待完成登录');
  await visible('初始正文');
  await button('确认已完成登录').click();
  await visible('刷新后的正文');
  await visible('已保存本机登录');
  status = '登录已失效或无访问权限，请重新登录';
  fail = true;
  await button('刷新正文').click();
  await page.getByRole('alert').filter({ hasText: '需要登录' }).waitFor();
  assert.doesNotMatch(await page.locator('body').innerText(), /fake-sensitive/);
  await visible('刷新后的正文');
  await visible(status);
  fail = false;
  await button('退出登录').click();
  await button('取消').click();
  assert.equal(actions.includes('forget'), false);
  assert.equal(actions.filter(op => op === 'status').length, 4);
  await button('退出登录').click();
  await button('确认退出').click();
  await visible('未保存登录');
  assert.equal(await page.locator('pre').count(), 0);
  await page.evaluate(() => document.documentElement.classList.add('dark'));
  status = '等待完成登录';
  await show('lanhu');
  await page.getByText(/只读模式/).waitFor();
  assert.ok(await button('同步目录').isDisabled());
  await visible('定时拉取已暂停');
  await button('恢复项目调度').click();
  await visible('定时拉取已开启');
  await visible(latest);
  const schedule = page.getByLabel('蓝湖定时状态');
  assert.match(await schedule.innerText(), /上次成功/);
  assert.match(await schedule.innerText(), /下次执行/);
  await button('每 30 分钟').click();
  await page.getByLabel('定时拉取间隔').fill('9');
  assert.ok(await button('保存计划').isDisabled());
  await page.getByLabel('定时拉取间隔').fill('45');
  await button('保存计划').click();
  await button('每 45 分钟').waitFor();
  latest = '已同步目录，刷新 3 页。';
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await visible(latest);
  await button('确认已完成登录').click();
  await visible('已保存本机登录');
  await show('api-doc');
  await visible('初始正文');
  await button('检查状态').click();
  await visible('已保存本机登录');
  await show('other', '');
  await visible('全局资料库 · 站点登录');
  await visible('初始正文');
  await button('退出登录').click();
  await button('确认退出').click();
  await visible('未保存登录');
  assert.equal(actions.filter(op => op === 'forget').length, 2);
});
