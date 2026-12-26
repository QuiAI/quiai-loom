import assert from 'node:assert/strict';
import { test } from 'node:test';
import { chromium } from 'playwright-core';
import { preview } from 'vite';

test('recent plugin directories fill the input without saving, including duplicate names and overflow', {
  skip: !process.env.QUITEER_BROWSER_PATH && 'Set QUITEER_BROWSER_PATH to Chrome',
}, async t => {
  const server = await preview({ root: 'apps/desktop', configFile: false, preview: { host: '127.0.0.1', port: 0 } });
  t.after(() => server.close());
  const browser = await chromium.launch({ executablePath: process.env.QUITEER_BROWSER_PATH });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 900, height: 600 } });
  page.setDefaultTimeout(5000);
  const paths = ['D:\\甲\\项目', 'D:\\乙\\项目', 'D:\\开发 目录 🦦', 'D:\\其他'];
  await page.addInitScript(dirs => {
    window.saved = [];
    window.__TAURI_INTERNALS__ = { transformCallback: () => 1, invoke: async (command, args) => {
      if (command === 'db_get_all_settings') return {};
      if (command === 'plugin_list') return { ok: true, result: [
        { manifest: { id: 'git-safety', name: 'Git 安全', scope: 'project' }, enabled: false },
      ] };
      if (command === 'manage_operation_history' && JSON.parse(args.request).action === 'recent-directories') {
        return JSON.stringify(dirs);
      }
      if (command === 'validate_workspace_directory') return { path: args.path };
      if (command === 'db_set_setting') window.saved.push(args);
      return JSON.stringify({ ok: true, result: {} });
    }};
  }, paths);
  await page.goto(server.resolvedUrls.local[0] + '#/tools/git-safety');
  const group = page.getByRole('group', { name: '最近目录' });
  const input = page.getByLabel('插件目录', { exact: true });
  await group.getByText('甲\\项目', { exact: true }).click();
  assert.equal(await input.inputValue(), paths[0]);
  await group.getByText('乙\\项目', { exact: true }).click();
  assert.equal(await input.inputValue(), paths[1]);
  await group.getByRole('button', { name: '全部目录' }).click();
  await page.getByRole('menuitem', { name: paths[3] }).click();
  assert.equal(await input.inputValue(), paths[3]);
  assert.deepEqual(await page.evaluate(() => window.saved), []);
  await page.getByRole('button', { name: '保存目录' }).click();
  await page.getByText('已保存插件目录').waitFor();
  assert.deepEqual(await page.evaluate(() => window.saved), [{ key: 'pluginDirectory.git-safety', value: paths[3] }]);
});
