import assert from 'node:assert/strict';
import { test } from 'node:test';
import { chromium } from 'playwright-core';
import { preview } from 'vite';

test('only workspace names can be selected, including paths with duplicate basenames', {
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
      if (command === 'db_get_all_settings') return {'pluginDirectory.git-safety':dirs[0]};
      if (command === 'plugin_list') return { ok: true, result: [
        { manifest: { id: 'git-safety', name: 'Git 安全', scope: 'project' }, enabled: false },
      ] };
      if (command === 'manage_operation_history' && JSON.parse(args.request).action === 'directory-workspaces') {
        return JSON.stringify([{name:'跨端',folders:dirs}]);
      }
      if (command === 'validate_workspace_directory') return { path: args.path };
      if (command === 'db_set_setting') window.saved.push(args);
      return JSON.stringify({ ok: true, result: {} });
    }};
  }, paths);
  await page.goto(server.resolvedUrls.local[0] + '#/tools/git-safety');
  await page.getByRole('button',{name:'选择工作区'}).click();
  await page.getByRole('menuitem',{name:'跨端'}).waitFor();
  assert.deepEqual(await page.getByRole('menuitem').allTextContents(),['跨端']);
  await page.getByRole('menuitem',{name:'跨端'}).click();
  await page.getByRole('button',{name:'查看快照'}).waitFor();
  for (const dir of paths) assert.ok(!(await page.content()).includes(dir));
  assert.doesNotMatch(await page.locator('main').innerText(),/选择目录|插件目录|保存目录|最近目录/);
  assert.deepEqual(await page.evaluate(()=>window.saved),[]);
});
