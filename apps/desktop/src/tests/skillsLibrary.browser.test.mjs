import assert from 'node:assert/strict';
import { test } from 'node:test';
import { chromium } from 'playwright-core';
import { preview } from 'vite';

test('background installation leaves navigation available and local copies support toggle and confirmed removal', async t => {
  const server = await preview({ root: 'apps/desktop', configFile: false, preview: { host: '127.0.0.1', port: 0 } });
  t.after(() => new Promise(resolve => server.httpServer.close(resolve)));
  const browser = await chromium.launch({ executablePath: process.env.QUITEER_BROWSER_PATH });
  t.after(() => browser.close());
  const page = await browser.newPage();
  page.setDefaultTimeout(5000);
  await page.goto('http://127.0.0.1:' + server.httpServer.address().port + '/?project=C%3A%2Ffixtures%2Fcatalog');
  const nav = page.getByRole('navigation', { name: '工作台主导航' });
  const skills = nav.getByRole('button', { name: '工具', exact: true });
  await skills.waitFor();
  await page.evaluate(() => {
    const ids = ['quiteer-shadow','node-experimental-check','node-test-runner','vue-best-practices',
      'antfu-vue','modern-web-guidance','chrome-devtools','playwright-cli','web-design-guidelines'];
    const local = { id: 'a'.repeat(64), name: ids[1], scope: 'global', origin: 'global', client: 'Claude Code',
      path: '/fixture/local', source: '', manageable: true, enabled: true, removable: false, alwaysOnTokens: 1, triggerTokens: 2 };
    let installed = [local];
    window.clearSkills = () => { installed = []; };
    window.writes = [];
    window.__TAURI_INTERNALS__ = {
      transformCallback: () => 1,
      async invoke(command, args = {}) {
        if (command === 'list_installed_skills') return JSON.stringify(args.catalogScope ? ids.map(id => {
          const found = installed.some(row => row.name === id);
          return { id, installed: found ? [local.client] : [], occupied: [], missing: found ? [] : [local.client], canInstall: !found };
        }) : installed);
        if (command === 'install_curated_skill') {
          window.writes.push('install');
          await new Promise(resolve => { window.finish = resolve; });
          installed.push({ ...local, id: 'b'.repeat(64), name: args.skillFlag, source: args.source, removable: true });
          return JSON.stringify({ installed: true, paths: ['fixture'], skipped: [] });
        }
        if (command === 'manage_skill') {
          window.writes.push(args.action);
          if (args.action === 'detach') {
            installed = installed.filter(row => row.id !== args.id);
            return '{"removed":1}';
          }
          local.enabled = args.action === 'enable';
          return JSON.stringify({ enabled: local.enabled });
        }
        return [];
      },
    };
  });
  await skills.click();
  await page.getByRole('button', { name: 'AI 接入与技能' }).click();
  await page.getByRole('button', { name: '技能库', exact: true }).click();
  const button = name => page.getByRole('button', { name, exact: true });
  await button('精选安装').click();
  const card = page.locator('.skills-tile').filter({ hasText: '原生测试运行器' });
  await card.getByRole('button', { name: '安装', exact: true }).click();
  await button('确认安装').click();
  await card.getByText('安装中…').waitFor();
  await button('返回已安装').click();
  await page.getByRole('switch', { name: 'Claude Code node-experimental-check' }).click();
  await page.getByText(/本地技能 · 已停用/).waitFor();
  await button('精选安装').click();
  await card.getByText('安装中…').waitFor();
  await page.evaluate(() => window.finish());
  await card.getByRole('button', { name: '卸载' }).waitFor();
  const local = page.locator('.skills-tile').filter({ hasText: '新 API 可用性检查' });
  await local.getByRole('button', { name: '卸载' }).click();
  await button('取消').click();
  assert.deepEqual(await page.evaluate(() => window.writes), ['install', 'disable']);
  await local.getByRole('button', { name: '卸载' }).click();
  await button('确认卸载').click();
  await local.getByRole('button', { name: '安装', exact: true }).waitFor();
  assert.deepEqual(await page.evaluate(() => window.writes), ['install', 'disable', 'detach']);
  await page.evaluate(() => window.clearSkills());
  await button('返回已安装').click();
  await page.locator('.skills-library').getByRole('button', { name: '刷新', exact: true }).click();
  await page.getByText('已安装 · 0').waitFor();
  await page.locator('.skills-tile').filter({ hasText: 'Quiteer Loom 工作流' }).waitFor();
  assert.doesNotMatch(await page.locator('.skills-library').innerText(), /quiteer-shadow|shadow-check|Quiteer Shadow/i);
  await page.setViewportSize({ width: 900, height: 580 });
  const filter = await page.getByLabel('筛选客户端').boundingBox();
  const search = await page.getByLabel('搜索已安装技能').boundingBox();
  assert.ok(Math.abs(filter.y - search.y) < 8);
});
