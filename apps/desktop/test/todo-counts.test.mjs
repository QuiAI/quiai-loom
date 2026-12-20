// Run from the repository root after building @quiai/loom-desktop.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { chromium } from 'playwright-core';
import { preview } from 'vite';

test('#252 counts require a complete read of the selected scope', {
  skip: !process.env.QUITEER_BROWSER_PATH && 'Set QUITEER_BROWSER_PATH to Chrome',
}, async t => {
  const server = await preview({ root: 'apps/desktop', configFile: false, preview: { host: '127.0.0.1', port: 0 } });
  t.after(() => new Promise(resolve => server.httpServer.close(resolve)));
  const browser = await chromium.launch({ executablePath: process.env.QUITEER_BROWSER_PATH });
  t.after(() => browser.close());
  const page = await browser.newPage();
  page.setDefaultTimeout(6000);
  await page.addInitScript(() => {
    const group = { workspace: '甲', projectRoot: '/tmp/a', todos: [{ id: '1', title: '可读待办' }] };
    window.__TAURI_INTERNALS__ = {
      invoke: async command => {
        if (command === 'read_workspaces_registry') return '[{"id":"a","name":"甲","path":"/tmp/a"}]';
        if (command === 'query_todos') {
          if (!window.empty) throw new Error('项目读取失败');
          return { ok: true, result: { todos: [] } };
        }
        if (command === 'query_all_todos') {
          const groups = window.complete ? [group] : [group, { workspace: '乙', todos: [], error: '读取失败' }];
          return { ok: true, result: { groups, incomplete: !window.complete } };
        }
        return {};
      },
    };
  });
  await page.goto('http://127.0.0.1:' + server.httpServer.address().port + '/#/');
  await page.getByText('项目读取失败').waitFor();
  assert.equal(await page.getByText('当前没有待处理事项').count(), 0);
  assert.equal(await page.getByRole('heading', { name: '进行中待办' }).locator('..').getByText('0').count(), 0);
  await page.getByRole('link', { name: '待办', exact: true }).click();
  const tab = name => page.getByRole('tab', { name, exact: true });
  const refresh = () => page.locator('button[title="刷新"]').click();
  const noCounts = async () => {
    for (const label of ['待完成', '已完成', '全部']) assert.equal(await tab(label).count(), 1);
  };
  await page.getByText('项目读取失败').waitFor();
  await noCounts();
  await page.evaluate(() => { window.empty = true; });
  await refresh();
  await tab('全部 (0)').waitFor();
  await tab('全部工作区').click();
  await page.getByText('乙：读取失败').waitFor();
  await page.getByText('可读待办').waitFor();
  await noCounts();
  await page.evaluate(() => { window.complete = true; });
  await refresh();
  await tab('待完成 (1)').waitFor();
  await tab('全部 (1)').waitFor();
  await tab('当前项目').click();
  await tab('全部 (0)').waitFor();
});
