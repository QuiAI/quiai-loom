import assert from 'node:assert/strict';
import { test } from 'node:test';
import { chromium } from 'playwright-core';
import { preview } from 'vite';

test('startup checks only enabled plugins and the market installs and rechecks without opening details', {
  skip: !process.env.QUITEER_BROWSER_PATH && 'Set QUITEER_BROWSER_PATH to Chrome',
}, async t => {
  const server = await preview({ root: 'apps/desktop', configFile: false, preview: { host: '127.0.0.1', port: 0 } });
  t.after(() => new Promise(resolve => server.httpServer.close(resolve)));
  const browser = await chromium.launch({ executablePath: process.env.QUITEER_BROWSER_PATH });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 1100, height: 800 } });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  page.setDefaultTimeout(10000);
  await page.addInitScript(() => {
    const ids = ['context7', 'quiteer-pilot', 'quiteer-plugin-feishu-tables', 'dbhub', 'sentry-observability',
      'graphify', 'codegraph', 'flutter-dart', 'web-electron-verify'];
    const installed = new Set();
    const ok = result => JSON.stringify({ ok: true, result });
    window.doctors = [];
    window.installs = [];
    window.__TAURI_INTERNALS__ = { transformCallback: () => 1, invoke: async (cmd, args) => {
      const { id, projectRoot: root } = args || {};
      if (cmd === 'db_get_all_settings') return Object.fromEntries(
        ids.filter(id => id !== 'sentry-observability').map(id => ['pluginDirectory.' + id, '/tmp/0']));
      if (cmd === 'validate_workspace_directory') return { path: args.path };
      if (cmd === 'db_set_setting') window.saved = args;
      if (cmd === 'read_workspaces_registry') return JSON.stringify(['甲', '乙'].map((name, i) =>
        ({ id: String(i), name, path: '/tmp/' + i })));
      if (cmd === 'query_daemon_health') return ok({ pid: 1 });
      if (cmd === 'plugin_list') return { ok: true, result: ids.map(id => ({ manifest: { id, name: id },
        enabled: root === '' ? id === 'sentry-observability' : root === '/tmp/1' ? ['context7', 'web-electron-verify'].includes(id)
          : !['codegraph', 'sentry-observability'].includes(id) })) };
      if (cmd === 'plugin_doctor') {
        window.doctors.push([root, id]);
        const issue = (key, detail = key) => ({ key, status: 'fail', label: key, detail });
        const fail = (...checks) => ({ ok: false, code: 'PLUGIN_DOCTOR_FAILED', doctor: { id, checks, status: 'fail' } });
        if (root === '/tmp/0' && id === 'web-electron-verify') {
          await new Promise(resolve => { window.finishOldScan = resolve; });
          return fail(issue('backend'));
        }
        if (id === 'flutter-dart' && !window.retry) { window.retry = true; throw new Error('检查超时'); }
        if (id === 'sentry-observability') return fail({ ...issue('Token'), missingRequired: 'configuration' });
        if (id === 'dbhub') return fail(issue('dsn', '请填写连接串'));
        if (id === 'quiteer-plugin-feishu-tables') {
          return installed.has(id) ? fail(issue('credentials', '请扫码登录')) : fail(issue('lark-cli'));
        }
        if (id === 'graphify') return fail(issue('python'), issue('graphify'));
        if (root === '/tmp/0' && id !== 'flutter-dart' && !installed.has(id)) return fail(issue(id === 'context7' ? 'mcp' : 'qpilot-binary'));
        return { ok: true, result: { id, status: 'pass', checks: [{ key: 'ok', status: 'pass' }] } };
      }
      if (cmd === 'plugin_resources' && args.action === 'install') {
        window.installs.push(id);
        if (window.installs.length === 1) throw new Error('下载中断');
        installed.add(id);
      }
      if (cmd === 'plugin_resources') return ok({ items: ['graphify', 'context7'].map(id => ({ id, available: '1' })) });
      if (cmd === 'plugin_data' && args.input.action === 'upgrade') {
        window.installs.push(id);
        installed.add(id);
        return { ok: true, result: {} };
      }
      if (cmd === 'manage_feishu_cli' && args.action === 'install') {
        window.installs.push('quiteer-plugin-feishu-tables');
        installed.add('quiteer-plugin-feishu-tables');
        return '{}';
      }
      if (cmd === 'plugin_enable' || cmd === 'plugin_disable') window.installs.push('unexpected toggle');
      return ok({});
    }};
  });
  const base = 'http://127.0.0.1:' + server.httpServer.address().port + '/#';
  await page.goto(base + '/');
  await page.waitForFunction(() => window.finishOldScan !== undefined);
  const doctors = await page.evaluate(() => window.doctors);
  assert.equal(doctors.length, 8);
  assert.equal(doctors.filter(([, id]) => id === 'codegraph').length, 0);
  assert.deepEqual(doctors.find(([, id]) => id === 'sentry-observability'), ['', 'sentry-observability']);
  await page.getByRole('navigation').getByRole('link', { name: '插件', exact: true }).click();
  const region = page.getByRole('region', { name: '插件依赖' });
  const install = id => region.getByRole('button', { name: '一键安装 ' + id, exact: true });
  await install('context7').waitFor();
  await install('graphify').waitFor();
  await region.getByText('请填写连接串').waitFor();
  await region.getByText('待配置 Token').waitFor();
  await region.getByText(/检查超时/).waitFor();
  assert.equal(await install('dbhub').count(), 0);
  await region.getByRole('button', { name: '重新检查' }).click();
  await region.getByText(/检查超时/).waitFor({ state: 'detached' });
  assert.deepEqual(await page.evaluate(() => window.installs), []);
  await install('context7').click();
  await region.getByText('下载中断').waitFor();
  await region.getByRole('button', { name: '重试安装 context7' }).click();
  await region.getByText('context7', { exact: true }).waitFor({ state: 'detached' });
  await install('quiteer-pilot').click();
  await region.getByText('quiteer-pilot', { exact: true }).waitFor({ state: 'detached' });
  await install('quiteer-plugin-feishu-tables').click();
  await region.getByText('请扫码登录').waitFor();
  assert.equal(page.url(), base + '/tools');
  assert.deepEqual(await page.evaluate(() => window.installs), ['context7', 'context7', 'quiteer-pilot', 'quiteer-plugin-feishu-tables']);
  assert.equal(await page.evaluate(() => window.doctors.length), 12);
  await page.getByRole('navigation').getByRole('link', { name: '工作台', exact: true }).click();
  await page.getByRole('navigation').getByRole('link', { name: '插件', exact: true }).click();
  await install('graphify').waitFor();
  assert.equal(await page.evaluate(() => window.doctors.length), 12);
  // Only the edited plugin changes roots. Its old scan must not publish a late failure.
  await page.goto(base + '/tools/web-electron-verify');
  await page.getByLabel('插件目录', { exact: true }).fill('/tmp/1');
  await page.getByRole('button', { name: '保存目录' }).click();
  await page.waitForFunction(() => window.doctors.some(([root, id]) => root === '/tmp/1' && id === 'web-electron-verify'));
  assert.deepEqual(await page.evaluate(() => window.saved), { key: 'pluginDirectory.web-electron-verify', value: '/tmp/1' });
  await page.goto(base + '/tools');
  await page.evaluate(async () => {
    window.finishOldScan();
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  });
  await region.getByText('待配置 Token').waitFor();
  await install('graphify').waitFor();
  assert.equal(await region.getByText('backend').count(), 0);
  assert.equal(await page.evaluate(() => window.doctors.some(([root, id]) => root === '/tmp/1' && id !== 'web-electron-verify')), false);
  assert.equal(await region.getByText('检查超时').count(), 0);
  assert.deepEqual(errors, []);
});
