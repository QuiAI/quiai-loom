// Run after building the desktop frontend, with QUITEER_BROWSER_PATH set.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { chromium } from 'playwright-core';
import { preview } from 'vite';

test('independent services, scoped library and live-only monitor', {
  skip: !process.env.QUITEER_BROWSER_PATH && 'Set QUITEER_BROWSER_PATH to Chrome',
}, async t => {
  const server = await preview({ root: 'apps/desktop', configFile: false, preview: { host: '127.0.0.1', port: 0 } });
  t.after(() => new Promise(resolve => server.httpServer.close(resolve)));
  const browser = await chromium.launch({ executablePath: process.env.QUITEER_BROWSER_PATH });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 1280, height: 820 } });
  page.setDefaultTimeout(6000);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.addInitScript(() => {
    const sources = ['lanhu', 'feishu-table', 'api-doc', 'mastergo', 'scenario', 'custom'].map(kind =>
      ({ kind, alias: kind, label: 'local-' + kind, url: 'https://example.invalid/' + kind }));
    const entries = ['feishu.cn', 'lanhuapp.com', 'mastergo.com'].map(id =>
      ({ id, revision: 1, source: { alias: id, label: id, url: 'https://www.' + id, kind: 'custom' } }));
    let revision = 0;
    let calls = [];
    let wake;
    window.activity = next => { calls = next; revision++; wake?.(); };
    const ok = result => JSON.stringify({ ok: true, result });
    window.__TAURI_INTERNALS__ = { invoke: async (cmd, args) => {
      if (cmd === 'db_get_all_settings') return JSON.parse(localStorage.getItem('settings') || '{}');
      if (cmd === 'db_set_setting') {
        const settings = JSON.parse(localStorage.getItem('settings') || '{}');
        localStorage.setItem('settings', JSON.stringify({ ...settings, [args.key]: args.value }));
        return;
      }
      if (cmd === 'read_workspaces_registry') return '[{"id":"a","name":"甲","path":"/tmp/a"}]';
      if (cmd === 'query_daemon_health') return ok({ pid: 1, projectHash: 'a' });
      if (cmd === 'query_sources') return ok({ sources });
      if (cmd === 'global_sources') return ok({ entries });
      if (cmd === 'save_workspace_source') {
        window.saved = JSON.parse(args.sourceJson);
        sources.push(window.saved);
        return ok(sources);
      }
      if (cmd === 'query_telemetry' && args.activityOnly) {
        if (args.after === revision) await new Promise(resolve => { wake = resolve; });
        if (!calls) throw new Error('disconnected');
        return ok({ revision, activeCalls: calls });
      }
      if (cmd === 'query_telemetry') return ok({ recentEvents: [
        { id: '1', timestamp: new Date().toISOString(), caller: 'codex', tool: 'trigger_lint' },
      ] });
      if (cmd === 'get_feishu_session_status') return '{"loggedIn":false}';
      return ok({});
    }};
  });
  const base = 'http://127.0.0.1:' + server.httpServer.address().port + '/#';
  await page.goto(base + '/library?tab=lanhu');
  const nav = page.getByRole('navigation');
  const link = name => nav.getByRole('link', { name, exact: true });
  const button = name => page.getByRole('button', { name, exact: true });
  await page.waitForURL(base + '/lanhu');
  const list = page.locator('#library-pages');
  assert.deepEqual(await list.getByRole('link').allTextContents(), ['接口文档', 'MasterGo', '其他']);
  await button('资料').click();
  await list.waitFor({ state: 'hidden' });
  await link('飞书').click();
  await page.getByText('local-feishu-table', { exact: true }).first().waitFor();
  await button('取消固定飞书').click();
  await link('飞书').waitFor({ state: 'detached' });
  await page.reload();
  await page.getByText('local-feishu-table', { exact: true }).first().waitFor();
  assert.equal(await link('飞书').count(), 0);
  await link('蓝湖').click();
  await link('插件').click();
  await button('将飞书固定到侧栏').click();
  await link('飞书').waitFor();
  for (const [name, kinds] of [
    ['蓝湖', ['local-lanhu', 'lanhuapp.com']],
    ['飞书', ['local-feishu-table', 'feishu.cn']],
    ['接口文档', ['local-api-doc']],
    ['其他', ['local-scenario', 'local-custom']],
    ['MasterGo', ['local-mastergo', 'mastergo.com']],
  ]) {
    await link(name).click();
    const combo = page.locator('main').getByRole('combobox').first();
    await combo.getByText(kinds[0], { exact: true }).waitFor();
    await combo.click();
    await page.getByRole('option').first().waitFor();
    assert.deepEqual((await page.getByRole('option').allTextContents()).map(s => s.replace(' (全局)', '')), kinds);
    await page.keyboard.press('Escape');
  }
  await button('添加').click();
  await page.getByPlaceholder('粘贴MasterGo链接…').fill('https://example.feishu.cn/docx/test');
  await button('保存').click();
  await page.getByText('链接与当前分类不符，请在对应页面添加。').waitFor();
  assert.equal(await page.evaluate(() => window.saved), undefined);
  await page.getByPlaceholder('粘贴MasterGo链接…').fill('https://mastergo.com/file/1');
  await button('保存').click();
  await page.waitForFunction(() => window.saved);
  const saved = await page.evaluate(() => window.saved);
  assert.equal(saved.pluginId, 'quiteer-plugin-mastergo');
  assert.equal(saved.releaseVersion, 'unassigned');
  await link('监控').click();
  const flow = page.locator('.loom-conduit-flow');
  await page.getByText('空闲', { exact: true }).waitFor();
  assert.equal(await flow.count(), 0);
  await page.evaluate(() => window.activity([{ caller: 'cursor', pluginId: 'lanhu-design', toolName: 'pull_source' }]));
  await page.getByText('1 个调用中').waitFor();
  assert.equal(await flow.count(), 2);
  assert.equal(await page.locator('animateMotion').count(), 2);
  await page.evaluate(() => window.activity([]));
  await page.getByText('空闲', { exact: true }).waitFor();
  assert.equal(await flow.count(), 0);
  assert.equal(await page.locator('animateMotion').count(), 0);
  assert.equal(await page.locator('path[style*="running"]').count(), 0);
  await page.evaluate(() => window.activity([{ caller: 'codex', pluginId: 'frontend-lint', toolName: 'lint' }]));
  await page.getByText('1 个调用中').waitFor();
  await page.evaluate(() => window.activity(null));
  await page.getByText('实时状态不可用').waitFor();
  assert.equal(await flow.count(), 0);
  assert.deepEqual(errors, []);
});
