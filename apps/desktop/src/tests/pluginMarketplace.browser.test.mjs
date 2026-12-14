import assert from 'node:assert/strict';
import path from 'node:path';
import { test } from 'node:test';
import { chromium } from 'playwright-core';
import { preview } from 'vite';

const screenshotDir = process.env.QUITEER_MARKETPLACE_SCREENSHOTS;

// Run from the repository root after building the desktop frontend.
test('plugin center interactions in the built desktop frontend', { timeout: 60_000 }, async () => {
  const server = await preview({ root: 'apps/desktop', configFile: false, preview: { host: '127.0.0.1', port: 0 } });
  let browser;
  try {
    browser = await chromium.launch({ executablePath: process.env.QUITEER_BROWSER_PATH });
    const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, permissions: ['clipboard-read', 'clipboard-write'] });
    const page = await context.newPage();
    page.setDefaultTimeout(5000);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    const capture = async name => {
      if (!screenshotDir) return;
      await page.locator('[data-vean-toast]').first().waitFor({ state: 'hidden' });
      await page.screenshot({ path: path.join(screenshotDir, name + '.png'), animations: 'disabled' });
    };
    await page.addInitScript(() => {
      localStorage.setItem('quiteer-loom:workspaces', JSON.stringify(location.search === '?project=' ? [] : [
        { id: 'fixture', name: 'Vue 桌面项目', path: 'C:/fixtures/vue-desktop', sources: [] },
      ]));
    });
    await page.goto('http://127.0.0.1:' + server.httpServer.address().port + '/?project=C%3A%2Ffixtures%2Fvue-desktop');
    const navigation = page.getByRole('navigation', { name: '工作台主导航' });
    const tools = navigation.getByRole('button', { name: '工具', exact: true });
    const tabs = page.getByRole('group', { name: '页面导航' });
    const plugins = async () => {
      await tools.click();
      await tabs.getByRole('button', { name: /^全部插件/ }).click();
    };
    const settings = navigation.getByRole('button', { name: '设置', exact: true });
    const center = page.getByRole('region', { name: '插件中心' });
    const details = page.getByRole('region', { name: '插件详情' });
    const presets = center.getByRole('region', { name: '岗位快捷预设' });
    const card = name => center.locator('.marketplace-card').filter({ has: page.getByRole('heading', { name, exact: true }) });
    const detailButton = plugin => plugin.getByRole('button', { name: '插件详情', exact: true });
    const project = 'Vue 桌面项目';
    const current = navigation.getByRole('button', { name: /切换项目/ });
    const scope = page.getByRole('combobox', { name: '插件管理范围' });
    const expectScope = async name => {
      await scope.getByText(name, { exact: true }).waitFor();
      if (name === '全局') await card('Graphify').getByText('工作区 · ' + project, { exact: true }).waitFor();
      else await presets.waitFor();
      await current.getByText(project, { exact: true }).waitFor();
    };
    const selectScope = async name => {
      await scope.click();
      await page.getByRole('option', { name, exact: true }).click();
      await expectScope(name);
    };
    const openMarket = async (name = project) => {
      await plugins();
      if (!await scope.getByText(name, { exact: true }).count()) await selectScope(name);
      else await expectScope(name);
    };
    const runtime = async () => {
      await navigation.getByRole('button', { name: '监控' }).click();
      await tabs.getByRole('button', { name: '服务与插件运行态' }).click();
    };
    const operations = page.getByRole('region', { name: '运行态' });
    const aiTab = navigation.getByRole('button', { name:'AI 接入', exact:true });
    const pin = async name => page.locator('.tool-entry').filter({ hasText: name }).getByText('钉选到侧栏').click();
    assert.equal(await navigation.locator('.dynamic-tabs').count(), 0);
    await tools.click();
    await pin('AI 接入');
    await page.reload();
    const mountedTabs = navigation.locator('.dynamic-tabs button.loom-nav-item:visible');
    assert.equal((await mountedTabs.first().innerText()).trim(), 'AI 接入');
    await aiTab.click({ button:'right' });
    await page.getByRole('button', { name:'取消固定', exact:true }).click();

    await plugins();
    await expectScope('全局');
    assert.deepEqual(await center.locator('.plugin-tier h2').allTextContents(), ['独立专属页 · 5', '后台工具 · 7']);
    await detailButton(card('Flutter / Dart 调试')).click();
    await details.getByText(/无需预先连接设备/).waitFor();
    assert.equal(await details.getByLabel('VM Service URI', { exact: true }).count(), 0);
    await details.getByRole('button', { name: '可选设置' }).click();
    await details.getByLabel('VM Service URI', { exact: true }).waitFor();
    await details.getByRole('button', { name: /返回插件列表/ }).click();
    assert.equal(await presets.count(), 0);
    const projectOnly = ['Graphify', '前端项目诊断', 'AI 接入', 'Git 安全'];
    for (const name of projectOnly) {
      await card(name).getByText('工作区 · ' + project, { exact: true }).waitFor();
      assert.equal(await card(name).getByRole('switch', { disabled: false }).count(), 1, name);
    }
    const assertDetailButtons = async () => {
      for (const item of await center.locator('.marketplace-card').all()) {
        const name = await item.getByRole('heading').innerText();
        assert.equal(await detailButton(item).count(), 1, name);
      }
    };
    await assertDetailButtons();
    await center.getByRole('button', { name: '体检全局已启用插件' }).waitFor();
    await card('Graphify').getByRole('button', { name: '一键恢复' }).waitFor();
    const diagnosticsCard = card('前端项目诊断');
    const diagnosticsTab = navigation.getByRole('button', { name: '前端项目诊断', exact: true });
    await diagnosticsCard.getByRole('switch').click();
    await diagnosticsCard.locator('[role=switch][aria-checked=true]').waitFor();
    await detailButton(diagnosticsCard).click();
    assert.equal(await details.getByRole('button', { name: '一键清理缓存' }).count(), 0);
    await details.getByText('管理范围 · ' + project, { exact: true }).waitFor();
    await details.getByRole('button', { name: '打开工具' }).click();
    await details.locator('div[tabindex="-1"]:focus').waitFor();
    assert.equal(await details.locator('header').getByRole('switch').getAttribute('aria-checked'), 'true');
    await details.getByRole('button', { name: /返回插件列表/ }).click();
    await expectScope('全局');
    await selectScope(project);
    assert.equal(await diagnosticsCard.getByRole('switch').getAttribute('aria-checked'), 'true');
    await selectScope('全局');
    await diagnosticsCard.getByRole('switch').click();
    await diagnosticsTab.waitFor({ state: 'hidden' });
    // A disabled plugin with no saved keys must notice the first edit.
    const sentryCard = card('Sentry');
    const sentrySwitch = sentryCard.getByRole('switch');
    assert.equal(await sentrySwitch.getAttribute('aria-checked'), 'false');
    await detailButton(sentryCard).click();
    await details.getByText('管理范围 · 全局', { exact: true }).waitFor();
    const save = details.getByRole('button', { name: '保存配置' });
    const projects = details.getByLabel(/项目标识/);
    const environment = details.getByLabel('默认环境', { exact: true });
    const token = details.getByLabel(/只读 Token/);
    assert.equal(await save.isDisabled(), true);
    await details.getByLabel('Sentry 根地址').fill('https://sentry.example.org');
    assert.equal(await save.isEnabled(), true);
    await details.getByLabel('组织标识').fill('example');
    const focus = await details.getByLabel('组织标识').evaluate(input => ({
      inner: getComputedStyle(input).outlineStyle,
      outer: input.closest('[data-vean-input-root]').matches(':focus-within'),
    }));
    assert.deepEqual(focus, { inner: 'none', outer: true });
    await projects.fill('web,desktop');
    await token.fill('fixture-token');
    assert.equal(await details.getByRole('button', { name: '去获取' }).getAttribute('title'), 'https://sentry.io/settings/account/api/auth-tokens/');
    assert.equal(await environment.getAttribute('placeholder'), '选填，留空查询所有环境');
    await save.click();
    await page.waitForFunction(() => document.querySelector('input[autocomplete="new-password"]')?.value === '********');
    assert.equal(await save.isDisabled(), true);
    await details.getByRole('button', { name: /返回插件列表/ }).click();
    assert.equal(await sentrySwitch.getAttribute('aria-checked'), 'false');
    await sentrySwitch.click();
    await detailButton(sentryCard).click();
    assert.equal(await projects.inputValue(), 'web,desktop');
    assert.equal(await environment.inputValue(), '');
    assert.equal(await token.inputValue(), '********');
    const regression = details.getByText('检查回归', { exact: true });
    for (const width of [900, 1440]) {
      await page.setViewportSize({ width, height: 1000 });
      assert.equal(await regression.evaluate(label => {
        const range = document.createRange();
        range.selectNodeContents(label);
        const button = label.closest('button');
        return range.getClientRects().length === 1 && button.scrollWidth <= button.clientWidth;
      }), true, '检查回归 must fit on one line at ' + width);
    }
    await details.getByRole('button', { name: /返回插件列表/ }).click();
    await sentrySwitch.click();
    const port = card('端口雷达');
    const portSwitch = port.getByRole('switch');
    const portTab = navigation.getByRole('button', { name: '端口雷达', exact: true });
    const followGlobal = details.getByRole('button', { name: '跟随全局开关', exact: true });
    await port.locator('[role="switch"][aria-checked="false"]').waitFor();
    await portSwitch.click();
    await port.locator('[role=switch][aria-checked=true]').waitFor();
    await selectScope(project);
    await assertDetailButtons();
    assert.equal(await portSwitch.getAttribute('aria-checked'), 'true');
    await detailButton(port).click();
    await details.getByRole('heading', { name: '端口雷达', exact: true }).waitFor();
    assert.equal(await followGlobal.count(), 0);
    await details.getByRole('button', { name: /返回插件列表/ }).click();

    // The workspace override survives changes to the global default, including a round trip.
    await portSwitch.click();
    await portTab.waitFor({ state: 'hidden' });
    await selectScope('全局');
    assert.equal(await portSwitch.getAttribute('aria-checked'), 'true');
    for (const enabled of [false, true]) {
      await portSwitch.click();
      await port.locator('[role="switch"][aria-checked="' + enabled + '"]').waitFor();
    }
    await selectScope(project);
    assert.equal(await portSwitch.getAttribute('aria-checked'), 'false');
    assert.equal(await portTab.count(), 0);
    assert.equal(await port.locator('[data-tone="warning"], .marketplace-diagnosis').count(), 0);
    await detailButton(port).click();
    await followGlobal.click();
    await followGlobal.waitFor({ state: 'hidden' });
    assert.equal(await portTab.count(), 0);
    await details.getByRole('button', { name: /返回插件列表/ }).click();
    assert.equal(await portSwitch.getAttribute('aria-checked'), 'true');

    await tools.click();
    await pin('AI 接入');
    assert.equal(await page.locator('.tool-entry').filter({ hasText: '端口雷达' }).count(), 0);
    await openMarket();
    await sentrySwitch.click();
    await tools.click();
    await pin('Sentry');
    await openMarket();
    // Reordering follows the vertical rail, with a keyboard path and an explicit menu.
    const first = mountedTabs.first();
    const firstName = await first.getAttribute('aria-label');
    await first.press('Shift+F10');
    assert.equal(await page.getByRole('button', { name: '上移', exact: true }).isDisabled(), true);
    await page.getByRole('button', { name: '下移', exact: true }).click();
    assert.equal(await mountedTabs.nth(1).getAttribute('aria-label'), firstName);
    await mountedTabs.nth(1).hover();
    await navigation.getByRole('button', { name: firstName + '的导航选项', exact: true }).click();
    await page.getByRole('button', { name: '上移', exact: true }).click();
    assert.equal(await first.getAttribute('aria-label'), firstName);
    await sentrySwitch.click();
    await selectScope('全局');
    await portSwitch.click();
    await portTab.waitFor({ state: 'hidden' });
    await selectScope(project);
    assert.equal(await portSwitch.getAttribute('aria-checked'), 'false');
    await navigation.getByRole('button', { name: '待办', exact: true }).click();
    await page.getByRole('heading', { name: '待办队列', exact: true }).waitFor();
    await current.click();
    await page.getByRole('button', { name: '工作区管理', exact: true }).click();
    await page.getByRole('heading', { name: '工作区配置', exact: true }).waitFor();
    await plugins();
    await expectScope(project);
    await center.getByText('演示数据', { exact: true }).waitFor();
    await center.getByText('根据项目内容推荐').waitFor();
    await capture('marketplace');

    const shortcuts = navigation.getByRole('group', { name: '常用功能' });
    assert.equal(await shortcuts.getByRole('button', { name: /飞书/ }).count(), 0);
    assert.equal(await mountedTabs.filter({ hasText: '蓝湖原型' }).count(), 0);
    assert.deepEqual(await shortcuts.getByRole('button').evaluateAll(items => items.map(item => item.getAttribute('aria-label'))),
      ['工作台', '待办', '资料', '工具', '监控']);
    const navBox = await navigation.boundingBox();
    const headerBox = await page.locator('.loom-topbar').boundingBox();
    assert.ok(navBox.x + navBox.width <= headerBox.x && navBox.height > headerBox.height);
    await page.getByRole('button', { name: '收起侧栏' }).click();
    assert.ok((await navigation.boundingBox()).width < navBox.width);
    await page.reload();
    await page.getByRole('button', { name: '展开侧栏' }).click();
    assert.equal((await navigation.boundingBox()).width, navBox.width);
    await plugins();
    await expectScope(project);
    await center.getByText('演示数据', { exact: true }).waitFor();
    const graphify = card('Graphify');
    const lanhu = card('蓝湖原型');

    const search = center.getByRole('textbox', { name: '搜索插件', exact: true });
    await search.fill('dbhub');
    assert.equal(await center.locator('.marketplace-card').count(), 1);
    await search.fill('');
    const categories = center.getByRole('group', { name: '插件分类' });
    assert.equal(await categories.getByRole('button').count(), 5);
    const cards = center.locator('.marketplace-card');
    const catalogSize = await cards.count();
    const all = categories.getByRole('button', { name: '全部 (' + catalogSize + ')' });
    const diagnostics = categories.getByRole('button', { name: /研发诊断与工具/ });
    await diagnostics.click();
    assert.equal((await diagnostics.textContent()).trim(), '研发诊断与工具 (' + await cards.count() + ')');
    await diagnosticsCard.getByRole('switch').click();
    await diagnosticsCard.locator('[role=switch][aria-checked=true]').waitFor();
    await diagnosticsCard.getByRole('switch').click();
    await diagnosticsTab.waitFor({ state: 'hidden' });
    await all.click();
    const devOps = categories.getByRole('button', { name: /研发运维与安全/ });
    await devOps.click();
    assert.equal((await devOps.textContent()).trim(), '研发运维与安全 (' + await cards.count() + ')');
    await card('Sentry').getByText('插件详情', { exact: true }).first().waitFor();
    await all.click();
    await selectScope('全局');
    await page.keyboard.press('Control+k');
    const sentrySearch = page.getByRole('dialog', { name: '命令面板' }).getByRole('combobox');
    await sentrySearch.fill('现场包');
    await page.getByRole('group', { name: /未启用插件/ }).getByRole('option', { name: /Sentry/ }).waitFor();
    await sentrySearch.press('Enter');
    await details.getByRole('heading', { name: 'Sentry' }).waitFor();
    await page.getByRole('button', { name: /返回插件列表/ }).click();
    await expectScope(project);
    await all.click();
    await sentryCard.getByRole('switch').click();
    for (const term of ['Sentry', 'sentry-observability']) {
      await page.keyboard.press('Control+k');
      await sentrySearch.fill(term);
      await sentrySearch.press('Enter');
      await page.getByRole('region', { name: 'Sentry' }).waitFor();
      await openMarket();
      assert.equal(await sentryCard.getByRole('switch').getAttribute('aria-checked'), 'true');
    }
    await page.keyboard.press('Control+k');
    await sentrySearch.fill('禁用 Sentry');
    await sentrySearch.press('Enter');
    await sentryCard.locator('[role="switch"][aria-checked="false"]').waitFor();
    await runtime();
    await operations.getByRole('row', { name: /Graphify/ }).first().getByText('已暂停（可一键恢复）', { exact: true }).waitFor();
    await capture('operations');
    await openMarket();
    await center.getByRole('button', { name: '快速启用 Context7 依赖文档' }).click();
    assert.equal(await card('Context7 依赖文档').getByRole('switch').getAttribute('aria-checked'), 'true');

    await graphify.getByRole('button', { name: '一键恢复', exact: true }).waitFor();
    assert.equal(await graphify.getByRole('button', { name: /^(环境体检|配置)$/ }).count(), 0);
    await detailButton(graphify).click();
    const secret = details.getByLabel('访问令牌', { exact: true });
    await details.getByText(/连续调用失败/).waitFor();
    assert.equal(await details.getByText(/微内核/).count(), 0);
    assert.doesNotMatch(await details.innerText(), /PLUGIN_|shadow-check plugin recover/);
    for (const name of ['重新体检', '查看运行日志', '尝试重启', '暂时禁用']) {
      const action = details.getByRole('button', { name, exact: true }).first();
      await action.waitFor();
      assert.equal(await action.isDisabled(), ['重新体检', '尝试重启'].includes(name), name);
    }
    assert.equal(await details.getByRole('button', { name: '一键恢复' }).isEnabled(), true);
    await secret.waitFor();
    assert.equal(await secret.inputValue(), '********');
    assert.ok((await details.boundingBox()).width > 700);
    assert.equal(await center.locator('.marketplace-card').count(), 0);
    assert.equal(await secret.getAttribute('type'), 'password');
    await capture('details');
    await details.getByRole('button', { name: /返回插件列表/ }).click();
    await details.waitFor({ state: 'hidden' });
    await detailButton(graphify).click();
    await secret.waitFor();
    await details.getByRole('button', { name: '显示访问令牌' }).click();
    assert.equal(await secret.getAttribute('type'), 'text');
    await details.getByRole('button', { name: '隐藏访问令牌' }).click();
    assert.equal(await secret.getAttribute('type'), 'password');
    await secret.fill('another-fixture-token');
    await details.getByRole('button', { name: '立即同步配置' }).click();
    assert.equal(await secret.inputValue(), 'another-fixture-token');
    await details.getByRole('button', { name: '保存配置' }).click();
    await page.waitForFunction(() => document.querySelector('input[autocomplete="new-password"]')?.value === '********');
    await details.getByRole('button', { name: '高级与技术详情' }).click();
    await details.getByRole('button', { name: '一键清理缓存' }).click();
    const confirm = page.getByRole('alertdialog', { name: '清理 Graphify 的外部缓存？' });
    await confirm.getByRole('button', { name: '清理缓存', exact: true }).click();
    await details.getByText('0 MB', { exact: true }).waitFor();
    await confirm.waitFor({ state: 'hidden' });
    await details.getByRole('button', { name: /返回插件列表/ }).click();
    await details.waitFor({ state: 'hidden' });

    const feishu = card('飞书');
    const cli = mountedTabs.and(navigation.getByRole('button', { name: '飞书 CLI', exact: true }));
    assert.equal(await cli.count(), 0);
    await feishu.getByRole('switch').click();
    await feishu.locator('[role=switch][aria-checked=false]').waitFor();
    await feishu.getByRole('switch').click();
    await feishu.locator('[role=switch][aria-checked=true]').waitFor();
    await feishu.getByRole('button', { name: '进入管理页' }).click();
    await page.getByRole('heading', { name: '飞书账号' }).waitFor();
    await openMarket();
    const lanhuLink = navigation.getByRole('button', { name: '蓝湖原型', exact: true });
    await lanhu.getByRole('switch').click();
    assert.equal(await lanhu.getByRole('button', { name: '进入管理页', disabled: false }).count(), 0);
    await detailButton(lanhu).waitFor();
    assert.equal(await lanhuLink.count(), 0);
    await lanhu.getByRole('switch').click();
    assert.equal(await lanhuLink.count(), 0);
    await lanhu.getByRole('button', { name: '进入管理页' }).click();
    await page.getByRole('heading', { name: '蓝湖原型', exact: true }).waitFor();

    await runtime();
    const row = operations.getByRole('row', { name: /Graphify/ }).first();
    await row.getByText('已暂停（可一键恢复）', { exact: true }).waitFor();
    await row.getByRole('button', { name: '一键恢复' }).click();
    await row.getByText('空闲', { exact: true }).waitFor();
    await row.getByRole('button', { name: '重启', exact: true }).waitFor();
    // Inspecting the runtime or configuration must not invoke another doctor.
    await row.getByRole('button', { name: 'Graphify', exact: true }).click();
    await secret.waitFor();
    assert.equal(await details.getByRole('button', { name: '重新体检' }).isEnabled(), true);
    await details.getByRole('button', { name: /返回运行态/ }).click();
    await openMarket();
    assert.equal(await graphify.getByRole('button', { name: /^(环境体检|配置|一键恢复)$/ }).count(), 0);
    await detailButton(graphify).click();
    await secret.waitFor();
    await details.getByRole('button', { name: /返回插件列表/ }).click();
    await runtime();
    await row.getByRole('button', { name: 'Graphify 日志' }).click();
    const logs = page.getByRole('dialog', { name: 'Graphify · 运行日志' });
    await logs.getByText('已允许再次调用，等待下一次调用。', { exact: true }).waitFor();
    const doctorLogs = logs.getByText('环境体检已完成。', { exact: true });
    assert.equal(await doctorLogs.count(), 0);
    await capture('logs');
    await page.keyboard.press('Escape');
    await logs.waitFor({ state: 'hidden' });
    await row.getByRole('button', { name: 'Graphify', exact: true }).click();
    await details.getByRole('button', { name: '重新体检' }).click();
    await details.getByRole('button', { name: /返回运行态/ }).click();
    await row.getByRole('button', { name: 'Graphify 日志' }).click();
    await doctorLogs.waitFor();
    assert.equal(await doctorLogs.count(), 1);
    await page.keyboard.press('Escape');
    await logs.waitFor({ state: 'hidden' });
    await settings.click();
    await page.getByRole('button', { name: '切换岗位预设', exact: true }).click();
    await expectScope(project);
    await presets.getByRole('button', { name: '通用办公 / 产品' }).click();
    await presets.getByRole('button', { name: '覆盖' }).click();
    await navigation.getByRole('button', { name: '工作台', exact: true }).click();
    await page.getByRole('heading', { name: '飞书资料', exact: true }).waitFor();
    await page.getByLabel('工作区指标').getByText('2 / ' + catalogSize, { exact: true }).waitFor();
    assert.equal(await page.getByRole('button', { name:'驾驶舱', exact:true }).count(), 0);
    await page.keyboard.press('Control+k');
    const palette = page.getByRole('dialog', { name:'命令面板' });
    assert.equal(await palette.getByRole('group', { name:/未启用插件/ }).count(), 0);
    const searchCommands = palette.getByRole('combobox');
    await searchCommands.fill('现场包');
    await palette.getByRole('group', { name:/未启用插件/ }).waitFor();
    await searchCommands.press('Enter');
    await page.getByRole('heading', { name:'Sentry', exact:true }).waitFor();
    await page.getByRole('button', { name:/返回插件列表/ }).click();
    await expectScope(project);
    await diagnosticsCard.getByRole('switch').click();
    await navigation.getByRole('button', { name:'工作台', exact:true }).click();
    await page.getByRole('heading', { name:'前端项目诊断', exact:true }).waitFor();
    await navigation.getByRole('button', { name:'监控', exact:true }).waitFor();
    await page.setViewportSize({ width: 900, height: 580 });
    await page.getByRole('button', { name: '展开侧栏' }).click();
    await page.locator('.loom-nav-backdrop').waitFor();
    await navigation.getByRole('button', { name: '资料', exact: true }).click();
    await page.locator('.loom-nav-backdrop').waitFor({ state: 'hidden' });
    await tabs.getByRole('button', { name: '蓝湖原型' }).click();
    await navigation.getByRole('button', { name: '资料', exact: true }).and(navigation.locator('[aria-current="page"]')).waitFor();
    await page.keyboard.press('Escape');
    await page.keyboard.press('Control+k');
    await searchCommands.fill('禁用 蓝湖原型');
    await searchCommands.press('Enter');
    await navigation.getByRole('button', { name:'工作台', exact:true }).and(navigation.locator('[aria-current="page"]')).waitFor();
    await page.setViewportSize({ width: 1440, height: 1000 });
    await openMarket();
    await presets.getByRole('button', { name:'前端开发' }).click();
    await presets.getByRole('button', { name:'覆盖' }).click();
    await page.waitForFunction(() => document.querySelector('[aria-label="岗位快捷预设"] [aria-pressed="true"]')?.textContent.trim() === '前端开发');
    assert.equal(await mountedTabs.count(), 2);
    const dbSwitch = card('DBHub').getByRole('switch');
    await dbSwitch.click();
    await tools.click();
    await pin('DBHub');
    assert.equal(await mountedTabs.count(), 3);
    assert.equal(await page.locator('.tool-entry').filter({ hasText: /Git 安全|前端项目诊断|端口雷达/ }).count(), 0);
    await page.locator('.tool-entry').filter({ hasText: 'DBHub' }).getByText('取消钉选').click();
    await openMarket();
    await dbSwitch.click();
    assert.equal(await card('Sentry').getByRole('switch').getAttribute('aria-checked'), 'true');
    await navigation.getByRole('button', { name:'工作台', exact:true }).click();
    await page.getByRole('heading', { name:'前端项目诊断', exact:true }).waitFor();
    await page.getByRole('heading', { name: 'Git 安全', exact: true }).waitFor();
    await page.getByLabel('工作区指标').getByText('7 / ' + catalogSize, { exact: true }).waitFor();
    const grid = page.locator('.overview-tool-grid');
    const priorities = await page.locator('.priorities').boundingBox();
    assert.ok((await grid.boundingBox()).y >= priorities.y + priorities.height);
    const columns = () => grid.evaluate(el => getComputedStyle(el).gridTemplateColumns.split(' ').length);
    await page.setViewportSize({ width: 1440, height: 960 });
    assert.equal(await columns(), 3);
    await page.setViewportSize({ width: 900, height: 720 });
    assert.equal(await columns(), 2);
    await page.setViewportSize({ width: 1440, height: 1000 });
    assert.equal(await page.getByRole('button', { name: '创建快照', exact: true }).isDisabled(), true);
    await settings.click();
    const guide = page.getByRole('dialog', { name: '选择岗位预设' });
    for (const close of ['escape', 'backdrop', 'cancel-minimal']) {
      await page.getByRole('button', { name: '重新引导' }).click();
      await guide.waitFor();
      if (close === 'escape') await page.keyboard.press('Escape');
      if (close === 'backdrop') await page.mouse.click(2, 2);
      if (close === 'cancel-minimal') {
        await guide.getByRole('button', { name: '先以最小工作台进入' }).click();
        await page.getByRole('alertdialog').getByRole('button', { name: '取消' }).click();
      }
      await guide.waitFor({ state: 'hidden' });
      assert.equal(await diagnosticsTab.count(), 0);
      await openMarket();
      assert.equal(await sentryCard.getByRole('switch').getAttribute('aria-checked'), 'true');
      await settings.click();
    }
    for (const action of ['取消', 'Escape', '仅追加', '覆盖']) {
      await page.getByRole('button', { name: '重新引导' }).click();
      const recommended = guide.getByRole('button', { name: /跨端客户端.*推荐/ });
      assert.equal(await recommended.getAttribute('aria-pressed'), 'true');
      await guide.getByRole('button', { name: '通用办公 / 产品' }).click();
      await guide.getByRole('button', { name: '进入工作区' }).click();
      const confirmation = guide.getByRole('group', { name: '确认应用岗位预设' });
      await confirmation.getByText(/覆盖将关闭.*Sentry/).waitFor();
      if (action === 'Escape') await page.keyboard.press('Escape');
      else await confirmation.getByRole('button', { name: action, exact: true }).click();
      if (action === '取消') await guide.getByRole('button', { name: '进入工作区' }).waitFor();
      if (await guide.isVisible()) await page.keyboard.press('Escape');
      await guide.waitFor({ state: 'hidden' });
      await navigation.getByRole('button', { name: '工作台', exact: true }).click();
      const count = action === '覆盖' ? 2 : action === '仅追加' ? 8 : 7;
      await page.getByLabel('工作区指标').getByText(count + ' / ' + catalogSize, { exact: true }).waitFor();
      assert.equal(await page.locator('.tool').count(), count);
      await settings.click();
    }
    // With no current directory, the global catalog must not use the first registered project.
    await page.goto('http://127.0.0.1:' + server.httpServer.address().port + '/?project=');
    await plugins();
    await scope.getByText('全局', { exact: true }).waitFor();
    for (const name of projectOnly) {
      await card(name).getByText('在上方选择工作区后管理').waitFor();
      assert.equal(await card(name).getByRole('switch').count(), 0, name);
      assert.equal(await detailButton(card(name)).count(), 0, name);
    }
    assert.deepEqual(errors, []);
  } finally {
    await browser?.close();
    await new Promise(resolve => server.httpServer.close(resolve));
  }
});
