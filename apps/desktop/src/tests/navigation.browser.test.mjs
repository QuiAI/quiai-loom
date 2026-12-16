import assert from 'node:assert/strict';
import { test } from 'node:test';
import { chromium } from 'playwright-core';
import { preview } from 'vite';

test('desktop sections, project recovery and keyboard shortcuts', async t => {
  const server = await preview({ root: 'apps/desktop', configFile: false, preview: { host: '127.0.0.1', port: 0 } });
  t.after(() => new Promise(resolve => server.httpServer.close(resolve)));
  const browser = await chromium.launch({ executablePath: process.env.QUITEER_BROWSER_PATH });
  t.after(() => browser.close());
  const page = await browser.newPage();
  page.setDefaultTimeout(5000);
  await page.goto('http://127.0.0.1:' + server.httpServer.address().port + '/?project=/tmp/fixture');
  const nav = page.locator('.loom-sidebar');
  const button = name => page.getByRole('button', { name, exact: true });
  await button('工作台').waitFor();
  assert.deepEqual(await nav.locator('.loom-nav-item').evaluateAll(nodes => nodes.map(n => n.ariaLabel)),
    ['工作台', '待办', '资料', '工具', '监控', '设置']);
  assert.equal(await page.locator('.loom-sync,.service-warning').count(), 0);
  await button('工具').click();
  const tabs = page.getByRole('group', { name: '页面导航' });
  assert.deepEqual(await tabs.getByRole('button').allTextContents(), ['已启用工具', 'AI 接入与技能', '全部插件（12）']);
  assert.equal(await page.locator('.tool-entry').filter({ hasText: '飞书' }).count(), 1);
  await button('监控').click();
  assert.deepEqual(await tabs.getByRole('button').allTextContents(), ['驾驶舱', '服务与插件运行态']);
  for (const name of ['服务与插件运行态', '驾驶舱']) {
    await button(name).click();
    assert.equal(await button(name).getAttribute('aria-pressed'), 'true');
  }
  for (const [query, label] of [
    ['飞书', '飞书资料'], ['AI 接入', 'AI 接入'], ['技能库', '技能库'],
    ['驾驶舱', '驾驶舱'], ['运行态', '服务与插件运行态'], ['工作区管理', '工作区配置'],
  ]) {
    await page.keyboard.press('Control+k');
    const input = page.getByRole('combobox', { name: '搜索命令' });
    await input.fill(query);
    await input.press('Enter');
    await input.waitFor({ state: 'hidden' });
    if (query === '工作区管理') await page.getByRole('heading', { name: label }).waitFor();
    else await page.locator('.section-tabs [aria-pressed=true]').and(button(label)).waitFor();
  }
  await button('设置').click();
  assert.equal(await page.getByText('本机存储').isVisible(), false);
  await page.getByText('高级与排查').click();
  await page.getByText('本机存储').waitFor();
  await page.getByText('默认缓存目录').waitFor();
  await button('调整主色').click();
  await page.getByRole('group', { name: '主题设置' }).waitFor();
  await page.keyboard.press('Escape');
  await page.getByRole('group', { name: '主题设置' }).waitFor({ state: 'detached' });
  await button('工作台').click();
  await nav.locator('.project-switch').click();
  const activeProject = page.locator('.project-menu [aria-pressed="true"]');
  await activeProject.waitFor();
  assert.equal(await activeProject.count(), 1);
  assert.ok((await activeProject.boundingBox()).height >= 32);
  const reconnect = page.locator('.project-menu').getByText('重新连接');
  // Simulate a disconnect on the actual click. Earlier injection lets the
  // periodic health check remove this online-only action during animation.
  await reconnect.evaluate(button => button.addEventListener('click', () => {
    window.__TAURI_INTERNALS__ = { invoke: async () => { throw new Error('offline'); } };
  }, { capture: true, once: true }));
  await reconnect.click();
  await page.locator('.service-warning').waitFor();
  await button('监控').click();
  await button('服务与插件运行态').click();
  assert.equal(await page.getByText(/正在读取插件目录/).count(), 0);
  assert.equal(await button('重新连接').count(), 1);
  assert.equal(await nav.locator('.loom-status-dot').getAttribute('data-active'), 'false');
  await page.evaluate(() => { delete window.__TAURI_INTERNALS__; });
  await button('重新连接').click();
  await page.locator('.service-warning').waitFor({ state: 'hidden' });
  await nav.locator('.loom-status-dot[data-active=true]').waitFor();
});
