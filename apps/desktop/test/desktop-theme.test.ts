import assert from 'node:assert/strict';
import test from 'node:test';
import { chromium } from 'playwright-core';
import { preview } from 'vite';

test('desktop theme survives reload and respects saved settings and local fallback', {
  skip: !process.env.QUITEER_BROWSER_PATH && 'Set QUITEER_BROWSER_PATH to Chrome',
}, async t => {
  const server = await preview({ root: 'apps/desktop', configFile: false, preview: { host: '127.0.0.1', port: 0 } });
  t.after(() => new Promise<void>(resolve => server.httpServer.close(() => resolve())));
  const browser = await chromium.launch({ executablePath: process.env.QUITEER_BROWSER_PATH });
  t.after(() => browser.close());
  const page = await browser.newPage();
  page.setDefaultTimeout(8000);
  await page.addInitScript({ content: `
    Object.assign(window, { __TAURI_INTERNALS__: {
      invoke: async (command, args) => {
        if (command === 'db_get_all_settings') return { theme: localStorage.getItem('dbTheme') };
        if (command === 'db_set_setting' && args.key === 'theme') localStorage.setItem('dbTheme', args.value);
        return {};
      },
    } });
  ` });
  await page.goto(server.resolvedUrls!.local[0] + '#/');
  const themed = (theme: string) => page.waitForFunction(value =>
    localStorage.getItem('loom.theme') === value && document.documentElement.classList.contains('dark') === (value === 'dark'), theme);
  await themed('dark');
  await page.getByTitle('切换深浅主题').click();
  await themed('light');
  assert.equal(await page.evaluate(() => localStorage.getItem('dbTheme')), 'light');
  await page.evaluate(() => localStorage.setItem('loom.theme', 'dark'));
  await page.reload();
  await themed('light');
  await page.evaluate(() => localStorage.removeItem('dbTheme'));
  await page.reload();
  await themed('light');
  await page.getByTitle('切换深浅主题').click();
  await themed('dark');
});
