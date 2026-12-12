import assert from 'node:assert/strict';
import { test } from 'node:test';
import { chromium } from 'playwright-core';
import { preview } from 'vite';

// Use the real built UI and only substitute the native resource channel.
test('shared components expose install progress, cancellation, retry, update and rollback', { timeout: 45_000 }, async () => {
  const server = await preview({ root: 'apps/desktop', configFile: false, preview: { host: '127.0.0.1', port: 0 } });
  let browser;
  try {
    browser = await chromium.launch({ executablePath: process.env.QUITEER_BROWSER_PATH });
    const page = await browser.newPage({ viewport: { width: 1180, height: 880 } });
    page.setDefaultTimeout(10_000);
    page.setDefaultNavigationTimeout(25_000);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.addInitScript(() => localStorage.setItem('quiteer-loom:workspaces', JSON.stringify([
      { id: 'fixture', name: 'Vue 桌面项目', path: 'C:/fixtures/vue-desktop', sources: [] },
    ])));
    await page.goto('http://127.0.0.1:' + server.httpServer.address().port + '/?project=C%3A%2Ffixtures%2Fvue-desktop');
    const market = page.getByRole('navigation', { name: '工作台主导航' }).getByRole('button', { name: '工具', exact: true });
    await market.waitFor();
    await page.evaluate(() => {
      const item = { id: 'dbhub', target: 'win32-x64', available: '2.1.0', bytes: 19893085, update: false };
      let cancel;
      let first = true;
      window.calls = [];
      window.__TAURI_INTERNALS__ = {
        transformCallback: () => 1,
        async invoke(command, { action, id, progress } = {}) {
          if (command !== 'plugin_resources') return [];
          window.calls.push([action, id]);
          if (action === 'install') {
            progress.onmessage(JSON.stringify({ stage: 'download', percent: 42 }));
            if (first) {
              first = false;
              await new Promise((_, reject) => { cancel = () => reject('下载已取消。'); });
            }
            item.previous = item.version;
            item.version = item.available;
            item.update = false;
          }
          if (action === 'cancel') cancel();
          if (action === 'check') {
            item.available = '2.1.1';
            item.update = true;
          }
          if (action === 'rollback') {
            [item.version, item.previous] = [item.previous, item.version];
            item.update = true;
          }
          return JSON.stringify({ ok: true, items: [item] });
        },
      };
    });
    await market.click();
    await page.getByRole('button', { name: /^全部插件/ }).click();
    const card = page.locator('.marketplace-card').filter({ has: page.getByRole('heading', { name: 'DBHub', exact: true }) });
    const before = await card.getByRole('switch').getAttribute('aria-checked');
    await card.getByRole('button', { name: '插件详情' }).click();
    const panel = page.getByRole('region', { name: '运行组件' });
    const install = panel.getByRole('button', { name: /下载组件.*19\.0 MB/ });
    await install.click();
    await panel.getByText('正在下载 42%').waitFor();
    await panel.getByRole('button', { name: '取消下载' }).click();
    await panel.getByText('下载已取消。').waitFor();
    await install.click();
    await panel.getByText(/本机已安装 2\.1\.0/).waitFor();
    await panel.getByRole('button', { name: '检查更新' }).click();
    await panel.getByRole('button', { name: /更新至 2\.1\.1/ }).click();
    await panel.getByText(/本机已安装 2\.1\.1/).waitFor();
    await panel.getByRole('button', { name: '回退到 2.1.0' }).click();
    await panel.getByText(/本机已安装 2\.1\.0/).waitFor();
    await page.getByRole('button', { name: /返回插件列表/ }).click();
    assert.equal(await card.getByRole('switch').getAttribute('aria-checked'), before);
    assert.deepEqual(await page.evaluate(() => window.calls), [
      ['status', null], ['install', 'dbhub'], ['cancel', 'dbhub'], ['install', 'dbhub'],
      ['check', null], ['install', 'dbhub'], ['rollback', 'dbhub'],
    ]);
    assert.deepEqual(errors, []);
  } finally {
    await browser?.close();
    await new Promise(resolve => server.httpServer.close(resolve));
  }
});
