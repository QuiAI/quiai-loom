// Run against the production frontend with the same Playwright setup as test-desktop-todos.mjs.
import assert from 'node:assert/strict';
import test from 'node:test';
import { preview } from 'vite';

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');

test('desktop toolbar keyboard navigation at minimum window size', async t => {
  const server = await preview({ root: 'apps/desktop', preview: { host: '127.0.0.1', port: 0 } });
  t.after(() => server.close());
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
  t.after(() => browser.close());

  for (const mode of ['light', 'dark']) {
    for (const key of ['Enter', 'Space']) {
      await t.test(mode + ' / ' + key, async t => {
        const page = await browser.newPage({ viewport: { width: 900, height: 580 }, colorScheme: mode });
        t.after(() => page.close());
        page.setDefaultTimeout(5000);
        await page.addInitScript(mode => localStorage.setItem('quiteer-loom:theme', mode), mode);
        await page.goto(server.resolvedUrls.local[0]);
        const press = key => page.keyboard.press(key);
        const button = name => page.getByRole('button', { name, exact: true });
        async function tabTo(target, limit) {
          for (let i = 0; i < limit; i++) {
            await press('Tab');
            if (await target.evaluate(el => el === document.activeElement)) return;
          }
          assert.fail('Tab missed ' + target + ', focused ' + await page.evaluate(() => document.activeElement.outerHTML.slice(0, 240)));
        }
        async function close(trigger) {
          await press('Escape');
          await page.getByRole('dialog', { name: await trigger.getAttribute('aria-label') }).waitFor({ state: 'hidden' });
          assert.ok(await trigger.evaluate(el => el === document.activeElement));
        }

        const theme = button('主题设置');
        await theme.waitFor();
        assert.equal(await page.locator('html').evaluate(el => el.matches('.dark, [data-theme="dark"]')), mode === 'dark');
        await tabTo(theme, 30);
        await press(key);
        await button('重置主题').waitFor();
        await tabTo(button('重置主题'), 1);
        await press('Enter');
        await tabTo(page.getByRole('tab', { name: mode === 'dark' ? '深色' : '浅色' }), 1);
        await tabTo(button('青碧'), 8);
        await press('Space');
        assert.equal(await button('青碧').getAttribute('aria-pressed'), 'true');
        await close(theme);

        const notifications = button('桌面通知');
        await tabTo(notifications, 1);
        await press(key);
        const toggle = page.getByRole('switch', { name: '系统通知' });
        await toggle.waitFor();
        await tabTo(toggle, 1);
        await press('Space');
        assert.equal(await toggle.getAttribute('aria-checked'), 'false');
        await close(notifications);

        await press(key);
        await toggle.waitFor();
        await press('Shift+Tab');
        assert.ok(await toggle.evaluate(el => el === document.activeElement));
        await close(notifications);
        await press('Shift+Tab');
        await press(key);
        await button('重置主题').waitFor();
        await press('Shift+Tab');
        assert.ok(await page.getByRole('dialog', { name: '主题设置' }).evaluate(el => el.contains(document.activeElement)));
        await close(theme);

        await theme.click();
        await button('重置主题').waitFor();
        await notifications.click();
        await toggle.waitFor();
        await close(notifications);
        await press('Control+k');
        await page.getByRole('combobox', { name: '搜索命令' }).waitFor();
      });
    }
  }
});
