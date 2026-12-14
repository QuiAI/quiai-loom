import assert from 'node:assert/strict';
import { test } from 'node:test';
import { chromium } from 'playwright-core';
import { preview } from 'vite';

// Run from the repository root after building the desktop frontend.
test('desktop startup always offers a way out of a stalled or failed launch', { timeout: 45_000 }, async t => {
  const server = await preview({ root: 'apps/desktop', configFile: false,
    build: { outDir: process.env.QUITEER_DESKTOP_DIST || 'dist' }, preview: { host: '127.0.0.1', port: 0 } });
  t.after(() => new Promise(resolve => server.httpServer.close(resolve)));
  const browser = await chromium.launch({ executablePath: process.env.QUITEER_BROWSER_PATH });
  t.after(() => browser.close());
  const url = 'http://127.0.0.1:' + server.httpServer.address().port;

  const open = async t => {
    const page = await browser.newPage();
    t.after(() => page.close());
    page.setDefaultTimeout(5000);
    await page.clock.install();
    return page;
  };
  const ready = async page => {
    await page.getByRole('navigation', { name: '工作台主导航' }).waitFor();
    await page.clock.fastForward(20_000);
    assert.equal(await page.locator('#desktop-startup, #desktop-startup-style').count(), 0);
  };

  await t.test('late settings can still resolve without a second launch or premature preference writes', async t => {
    const page = await open(t);
    await page.addInitScript(() => {
      window.__TAURI_INTERNALS__ = {
        invoke(command) {
          if (command !== 'db_get_all_settings') throw new Error('Unexpected bridge call ' + command);
          return new Promise(resolve => {
            window.finishSettings = () => {
              delete window.__TAURI_INTERNALS__;
              resolve(JSON.stringify({ theme: 'light' }));
            };
          });
        },
      };
    });
    await page.goto(url);
    await page.waitForFunction(() => typeof window.finishSettings === 'function');
    const panel = page.getByRole('region', { name: '工作台启动' });
    await panel.getByRole('status').filter({ hasText: '正在启动工作台…' }).waitFor();
    assert.equal(await panel.getByRole('button').count(), 0);
    await page.clock.fastForward(10_000);
    await panel.getByRole('button', { name: '重新加载' }).waitFor();
    assert.equal(await panel.getAttribute('data-state'), 'delayed');
    assert.equal(await page.evaluate(() => localStorage.getItem('__VEAN_THEME')), null);
    await page.evaluate(() => window.finishSettings());
    await ready(page);
    assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('__VEAN_THEME')).mode), 'light');
  });

  await t.test('workspace connection starts siblings independently and browsing only probes', async t => {
    const page = await open(t);
    await page.addInitScript(() => localStorage.setItem('quiteer-loom:workspaces', JSON.stringify([
      { id: 'one', name: '当前组', path: '/base', folders: ['/base', '/im', '/contacts'], sources: [] },
      { id: 'two', name: '其他组', path: '/other', sources: [] },
    ])));
    await page.goto(url + '/?project=%2Fbase');
    const group = page.getByRole('button', { name: '切换项目 · 当前组', exact: true });
    const repo = page.getByRole('combobox', { name: '切换仓库' });
    await repo.click();
    await page.getByRole('option', { name: 'im', exact: true }).click();
    await repo.getByText('im', { exact: true }).waitFor();
    // Vean restores focus after closing the select. Let it finish before opening the sidebar popover.
    await repo.and(page.locator(':focus')).waitFor();
    await group.click();
    assert.deepEqual(await page.locator('.project-menu button').allTextContents().then(items => items.slice(0, 3)), ['全局', '当前组', '其他组']);
    await page.locator('.project-menu').getByText('当前组', { exact: true }).click();
    await repo.getByText('base', { exact: true }).waitFor();
    await group.click();
    await page.getByRole('button', { name: '工作区管理', exact: true }).click();
    await page.getByText('本地服务已连接').first().waitFor();
    assert.equal(await page.getByText(/^(设为)?主要$/).count(), 0);
    await page.evaluate(() => {
      window.starts = [];
      window.attempts = 0;
      const running = new Set();
      window.__TAURI_INTERNALS__ = {
        async invoke(command, { projectRoot, background } = {}) {
          if (command === 'start_daemon') {
            window.starts.push([projectRoot, background]);
            if (projectRoot === '/im' && background) throw new Error('已手动停止');
            running.add(projectRoot);
          }
          if (command === 'query_daemon_health') {
            if (projectRoot === '/base' && ++window.attempts < 3) throw new Error('starting');
            if (!running.has(projectRoot)) throw new Error('offline');
            return JSON.stringify({ ok: true, result: { pid: projectRoot === '/im' ? 33 : 22,
              projectRoot, projectHash: 'fixture', engines: { lint: { status: 'ready', detail: '' },
                typecheck: { status: 'ready', detail: '' } }, summary: { errorCount: 0, warningCount: 0 } } });
          }
          return JSON.stringify({ ok: true, result: { recentEvents: [], diagnostics: [], summary: {} } });
        },
      };
    });
    await page.getByRole('button', { name: /切换项目/ }).click();
    await page.locator('.project-menu').getByText('重新连接').click();
    await page.getByText('已手动停止', { exact: false }).first().waitFor();
    await page.waitForFunction(() => window.attempts >= 3);
    await page.locator('.loom-status-dot[data-active=true]').waitFor();
    await page.locator('.record-row').filter({ hasText: '已手动停止' }).getByRole('button', { name: '重新连接', exact: true }).click();
    await page.locator('.record-row').filter({ hasText: '/im' }).getByText('本地服务已连接').waitFor();
    await page.getByRole('main').getByRole('button', { name: '其他组', exact: true }).click();
    await page.getByRole('button', { name: '启动本地服务', exact: true }).waitFor();
    assert.deepEqual(await page.evaluate(() => window.starts), [
      ['/base', false], ['/im', true], ['/contacts', true], ['/im', false],
    ]);
  });

  await t.test('a stalled library read times out and refresh can recover', async t => {
    const page = await open(t);
    await page.goto(url);
    const library = page.getByRole('button', { name: '资料', exact: true });
    await library.waitFor();
    await page.evaluate(() => {
      window.__TAURI_INTERNALS__ = { invoke: async command => {
        if (command === 'global_sources' && !window.online) return new Promise(() => {});
        return JSON.stringify({ ok: true, result: { entries: [] } });
      } };
    });
    await library.click();
    await page.getByText('正在读取资料…').waitFor();
    await page.clock.fastForward(6500);
    await page.getByText(/资料库暂时无法连接/).waitFor();
    assert.equal(await page.getByText('正在读取资料…').count(), 0);
    await page.evaluate(() => { window.online = true; });
    await page.getByRole('button', { name: '刷新资料库' }).click();
    await page.getByText(/暂无资料/).waitFor();
  });

  await t.test('long AI config paths wrap without widening the desktop or changing JSON', async t => {
    const page = await open(t);
    const project = 'C:/fixtures/' + 'very-long-path/'.repeat(14) + 'base';
    await page.goto(url + '/?project=' + encodeURIComponent(project));
    await page.getByRole('button', { name: '工具', exact: true }).click();
    await page.getByRole('button', { name: 'AI 接入与技能' }).click();
    await page.getByText('MCP 端点', { exact: true }).click();
    const config = page.locator('#client-configuration');
    await config.getByText('Antigravity', { exact: true }).click();
    const code = config.locator('pre code').filter({ hasText: 'mcpServers' }).first();
    const json = await code.textContent();
    assert.ok(JSON.parse(json).mcpServers['shadow-toolchain'].args.includes(project));
    for (const width of [1180, 900]) {
      await page.setViewportSize({ width, height: 762 });
      await page.clock.fastForward(500);
      for (const selector of ['.desktop-canvas', '#client-configuration', '.config-preview-viewport']) {
        const boxes = page.locator(selector);
        assert.ok(await boxes.count());
        assert.ok(await boxes.evaluateAll(nodes => nodes.every(el => el.scrollWidth <= el.clientWidth + 1)), selector);
      }
      assert.equal(await code.textContent(), json);
    }
  });

  await t.test('a missing entry script retries only once on explicit request', async t => {
    const page = await open(t);
    let attempts = 0;
    await page.route(/\/assets\/index-[^/]+\.js$/, route => ++attempts === 1 ? route.abort() : route.continue());
    await page.goto(url);
    const retry = page.getByRole('button', { name: '重新加载' });
    await retry.waitFor();
    await page.clock.fastForward(30_000);
    assert.equal(await page.locator('#desktop-startup').getAttribute('data-state'), 'failed');
    assert.equal(attempts, 1);
    await retry.click();
    await ready(page);
    assert.equal(attempts, 2);
  });

  await t.test('a bootstrap exception leaves the recovery action visible without displaying private details', async t => {
    const page = await open(t);
    await page.addInitScript(() => {
      const setItem = Storage.prototype.setItem;
      Storage.prototype.setItem = function (key, value) {
        if (key === 'quiteer-loom:theme-migration:1') throw new Error('private storage details');
        return setItem.call(this, key, value);
      };
    });
    await page.goto(url);
    await page.getByRole('button', { name: '重新加载' }).waitFor();
    assert.equal(await page.locator('#desktop-startup').getAttribute('data-state'), 'failed');
    assert.doesNotMatch(await page.locator('body').innerText(), /private storage details/);
  });
});
