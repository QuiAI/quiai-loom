// Run from the repository root after building the desktop frontend.
import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';
import { preview } from 'vite';

const server = await preview({ root: 'apps/desktop', configFile: false, preview: { host: '127.0.0.1', port: 0 } });
let browser;
try {
  browser = await chromium.launch({ executablePath: process.env.QUITEER_BROWSER_PATH });
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.addInitScript(() => {
    const kinds = ['feishu-table', 'lanhu', 'api-doc', 'mastergo', 'scenario', 'custom'];
    const workspaces = ['Apple', 'Pear'].map(name => ({
      id: name, name, path: '/tmp/' + name,
      sources: kinds.map(kind => ({
        kind, label: name + ' ' + kind, alias: kind, pluginId: 'fixture',
        releaseVersion: 'v1', url: 'https://example.invalid/' + kind,
      })),
    }));
    workspaces[0].folders = ['/tmp/Apple', '/tmp/Apple-web'];
    localStorage.setItem('quiteer_last_project', '/tmp/Apple');
    localStorage.setItem('quiteer-loom:workspaces', JSON.stringify(workspaces));
  });
  await page.goto('http://127.0.0.1:' + server.httpServer.address().port);
  const nav = page.getByRole('navigation', { name: '工作台主导航' });

  page.setDefaultTimeout(6000);
  const current = nav.getByRole('button', { name: /切换项目/ });
  const choose = async name => {
    await current.click();
    await page.locator('.project-menu').getByRole('button', { name, exact: true }).click();
    await current.getByText(name, { exact: true }).waitFor();
  };
  await current.getByText('全局', { exact: true }).waitFor();
  assert.equal(await page.locator('.loom-topbar [role="combobox"], .loom-topbar .loom-branch').count(), 0);
  assert.equal(await nav.getByRole('button', { name: /飞书/ }).count(), 0);
  const children = page.getByRole('group', { name: '页面导航' });
  const library = nav.getByRole('button', { name: '资料', exact: true });
  assert.equal(await page.getByRole('combobox', { name: '切换仓库' }).count(), 0);
  await page.getByRole('heading', { name: '待办队列' }).waitFor();
  await choose('Apple');
  const repository = page.getByRole('combobox', { name: '切换仓库' });
  await repository.getByText('Apple', { exact: true }).waitFor();
  for (const name of ['Apple-web', 'Apple']) {
    await repository.click();
    await page.getByRole('option', { name, exact: true }).click();
    await repository.getByText(name, { exact: true }).waitFor();
    await repository.and(page.locator(':focus')).waitFor();
    assert.equal((await current.innerText()).trim(), 'Apple');
  }
  await library.click();
  assert.deepEqual(await children.getByRole('button').allTextContents(),
    ['全部资料', '飞书资料', '蓝湖原型', '接口文档', '其他']);
  await page.getByText('Pear api-doc', { exact: true }).waitFor();
  assert.equal(await page.locator('table strong').count(), 12);
  const searchSource = page.getByLabel('搜索资料源');
  await searchSource.fill('Pear api-doc');
  assert.deepEqual(await page.locator('table strong').allTextContents(), ['Pear api-doc']);
  const categories = {
    '飞书资料': ['feishu-table'], '蓝湖原型': ['lanhu'],
    '其他': ['mastergo', 'scenario', 'custom'], '接口文档': ['api-doc'],
  };
  for (const [name, kinds] of Object.entries(categories)) {
    await children.getByRole('button', { name, exact: true }).click();
    await page.getByText('Apple ' + kinds[0], { exact: true }).waitFor();
    assert.deepEqual((await page.locator('table strong').allTextContents()).sort(),
      ['Apple', 'Pear'].flatMap(owner => kinds.map(kind => owner + ' ' + kind)).sort());
    assert.equal(await page.getByRole('heading', { name: '飞书账号' }).count(), name === '飞书资料' ? 1 : 0);
    await page.getByRole('button', { name: '+ 添加链接' }).click();
    await page.locator('#library-label').waitFor();
    await page.getByText('仅允许读取已选项目，不含回填。新增项目需重新选择。').waitFor();
    await page.getByText('仅在所选范围可见', { exact: true }).waitFor();
    if (name === '接口文档') {
      await page.evaluate(() => {
        window.__TAURI_INTERNALS__ = { invoke: async (command, args) => {
          if (command === 'global_sources') window.savedLink = JSON.parse(args.requestJson).entry;
          return JSON.stringify({ ok: true, result: { entries: [] } });
        } };
      });
      await page.locator('#library-label').fill('接口');
      await page.locator('#library-url').fill('https://example.invalid/api');
      await page.getByRole('button', { name: '保存链接' }).click();
      await page.waitForFunction(() => window.savedLink);
      const saved = await page.evaluate(() => { delete window.__TAURI_INTERNALS__; return window.savedLink; });
      assert.equal(saved.global, false);
      assert.deepEqual(saved.groups, ['Apple']);
      assert.deepEqual(saved.agentGroups, [{ id: 'Apple', projects: ['/tmp/Apple'] }]);
      assert.deepEqual(saved.agentProjects, []);
    }
    await page.getByRole('button', { name: '取消', exact: true }).click();
    if (name === '其他') {
      await page.getByRole('combobox', { name: '筛选资料工作区' }).click();
      await page.getByRole('option', { name: 'Pear', exact: true }).click();
      assert.deepEqual((await page.locator('table strong').allTextContents()).sort(), kinds.map(kind => 'Pear ' + kind).sort());
      await current.getByText('Apple', { exact: true }).waitFor();
      await library.click();
      await page.getByText('Apple feishu-table', { exact: true }).waitFor();
      assert.equal(await page.locator('table strong').count(), 12);
    }
  }

  await page.getByRole('row').filter({ hasText: 'Apple api-doc' }).getByRole('button', { name: '编辑', exact: true }).click();
  await page.locator('#source-label').fill('新增接口');
  await page.locator('#source-url').fill('https://example.invalid/openapi');
  await page.getByRole('button', { name: '保存链接' }).click();
  await page.getByText('新增接口', { exact: true }).waitFor();
  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('quiteer-loom:workspaces')));
  assert.equal(saved[0].sources.find(source => source.label === '新增接口').kind, 'api-doc');
  assert.equal(saved[1].sources.length, 6);

  await page.getByRole('combobox', { name: '筛选资料工作区' }).click();
  await page.getByRole('option', { name: /Pear/ }).click();
  await page.getByText('Pear api-doc', { exact: true }).waitFor();
  assert.equal(await page.getByText('新增接口', { exact: true }).count(), 0);
  await nav.getByRole('button', { name: '工具', exact: true }).click();
  await children.getByRole('button', { name: /^全部插件/ }).click();
  await page.getByRole('region', { name: '插件中心' }).getByRole('heading', { name: /^插件市场/ }).waitFor();
  await page.getByRole('button', { name: '刷新插件', exact: true }).click();
  await page.getByRole('heading', { name: '已发现插件 (2)' }).waitFor();
  assert.equal(await page.getByRole('heading', { name: /任务包列表/ }).count(), 0);
  assert.equal(await page.getByRole('button', { name: '管理资料源' }).count(), 0);
  await library.click();
  await children.getByRole('button', { name: '飞书资料' }).click();
  await page.getByText('Pear feishu-table', { exact: true }).waitFor();
  assert.match(await current.textContent(), /Apple/);
  await page.getByRole('heading', { name: '飞书账号' }).waitFor();
  assert.equal(await page.getByLabel('搜索飞书任务').count(), 0);
  await page.evaluate(() => {
    window.__TAURI_INTERNALS__ = {
      invoke: async (cmd, data) => {
        if (cmd === 'get_feishu_session_status') return JSON.stringify({ loggedIn: true });
        if (cmd !== 'feishu_tasks_read') throw new Error('unexpected bridge command ' + cmd);
        const task = { task_guid: 'row-1', task_id: 'T01', title: '任务弹窗测试', tasklists: [], status: 'open' };
        return JSON.stringify({ ok: true, data: data.action === 'list' ? { tasks: [task], tasklists: [] }
          : data.action === 'show' ? { task: { summary: task.title, description: '详情正文' }, comments: [{ id: '1', content: '查看评论' }] }
          : { allowComplete: false } });
      },
    };
  });
  await page.getByRole('button', { name: '重新检测', exact: true }).click();
  await page.getByRole('button', { name: '立即同步' }).click();
  const taskTitle = page.getByRole('button', { name: '任务弹窗测试', exact: true });
  await taskTitle.waitFor();
  const taskSearch = page.getByLabel('搜索飞书任务');
  await taskSearch.fill('弹窗');
  const popup = page.getByRole('dialog', { name: '任务弹窗测试' });
  assert.equal(await popup.count(), 0);
  await taskTitle.click();
  await popup.getByText('查看评论', { exact: true }).waitFor();
  await page.keyboard.press('Escape');
  await popup.waitFor({ state: 'hidden' });
  assert.equal(await taskSearch.inputValue(), '弹窗');
  await taskTitle.click();
  await popup.getByRole('button', { name: '关闭', exact: true }).click();
  await popup.waitFor({ state: 'hidden' });
  await page.evaluate(() => {
    const groups = ['全局', 'Apple', 'Pear'].map((workspace, i) => ({
      workspace, projectRoot: i ? '/tmp/' + workspace : '',
      todos: [{ id: 'T-01', revision: 0, title: '任务' + i, priority: 'normal', status: 'pending', createdAt: '2026-01-01' }],
    }));
    window.__TAURI_INTERNALS__.invoke = async (command, input) => {
      if (command === 'query_all_todos') return JSON.stringify({ ok: true, result: { groups } });
      if (command === 'db_sync_todos' || command === 'db_set_setting') return;
      if (command === 'edit_todo') {
        const row = groups.find(group => group.projectRoot === input.projectRoot).todos[0];
        row.status = input.status;
        return JSON.stringify({ ok: true, result: row });
      }
      throw new Error('Unexpected command ' + command);
    };
  });
  await nav.getByRole('button', { name: '待办', exact: true }).click();
  await page.getByText('任务2', { exact: true }).waitFor();
  assert.equal(await page.locator('.todo-table tbody tr').count(), 3);
  const todoScope = page.getByRole('combobox', { name: '筛选待办工作区' });
  await todoScope.click();
  await page.getByRole('option', { name: 'Pear', exact: true }).click();
  assert.equal(await page.locator('.todo-table tbody tr').count(), 1);
  await page.getByRole('checkbox', { name: /Pear.*任务2/ }).click();
  await page.getByRole('row').filter({ hasText: '任务2' }).getByText('已完成', { exact: true }).waitFor();
  await todoScope.click();
  await page.getByRole('option', { name: '全部工作区', exact: true }).click();
  assert.equal(await page.getByRole('checkbox', { name: /Apple.*任务1/ }).isChecked(), false);
  assert.match(await current.textContent(), /Apple/);
  await page.evaluate(() => { delete window.__TAURI_INTERNALS__; });
  await page.getByRole('button', { name: '新建待办', exact: true }).click();
  await page.getByRole('combobox', { name: '待办归属' }).getByText('全局', { exact: true }).waitFor();
  await page.keyboard.press('Escape');
  await page.getByRole('dialog').waitFor({ state: 'hidden' });
  await page.keyboard.press('Control+k');
  const palette = page.getByRole('dialog', { name: '命令面板' });
  const commandSearch = palette.getByRole('combobox', { name: '搜索命令' });
  await commandSearch.waitFor();
  assert.equal(await commandSearch.evaluate(element => element === document.activeElement), true);
  assert.equal(await commandSearch.getAttribute('aria-activedescendant'), null);
  await commandSearch.press('Enter');
  assert.equal(await palette.isVisible(), true);
  assert.equal(await commandSearch.getAttribute('aria-activedescendant'), null);
  await commandSearch.fill('操作记录');
  assert.equal(await palette.getByRole('option').count(), 0);
  await commandSearch.fill('工作区管理');
  await commandSearch.press('ArrowDown');
  await commandSearch.press('Enter');
  await palette.waitFor({ state: 'hidden' });
  await page.getByRole('heading', { name: '工作区配置', exact: true }).waitFor();
  await nav.getByRole('button', { name: '设置', exact: true }).click();
  await page.getByRole('button', { name: /浅色/ }).click();
  await page.waitForFunction(() => getComputedStyle(document.documentElement).getPropertyValue('--loom-panel').trim() === '#fff');
  await page.getByRole('button', { name: /深色/ }).click();
  await page.waitForFunction(() => getComputedStyle(document.documentElement).getPropertyValue('--loom-panel').trim() === '#0a0a0a');
  await page.getByRole('switch', { name: '全局命令快捷键' }).click();
  await page.keyboard.press('Control+k');
  assert.equal(await palette.count(), 0);
  await page.getByRole('button', { name: '搜索工作台' }).click();
  await commandSearch.waitFor();
  await page.keyboard.press('Escape');
  await palette.waitFor({ state: 'hidden' });
  await choose('全局');
  await nav.getByRole('button', { name: '工作台', exact: true }).click();
  await page.getByRole('heading', { name: '待办队列' }).waitFor();
  assert.equal(await nav.getByRole('button', { name: 'Git 安全', exact: true }).count(), 0);
  assert.deepEqual(errors, []);

  const fresh = await browser.newPage();
  try {
    await fresh.goto('http://127.0.0.1:' + server.httpServer.address().port);
    const onboarding = fresh.getByRole('dialog', { name:'选择岗位预设' });
    await fresh.getByRole('heading', { name: '待办队列' }).waitFor();
    assert.equal(await onboarding.count(), 0);
    await fresh.evaluate(() => localStorage.setItem('quiteer-loom:workspaces', JSON.stringify([
      { id:'first', name:'首次体验', path:'/tmp/first', sources:[] },
    ])));
    await fresh.goto('http://127.0.0.1:' + server.httpServer.address().port + '/?project=/tmp/first');
    const freshNav = fresh.getByRole('navigation', { name:'工作台主导航' });
    await freshNav.getByRole('button', { name:'设置', exact:true }).click();
    await fresh.getByRole('button', { name:'重新引导' }).click();
    await onboarding.getByRole('button', { name:'测试验收' }).click();
    const preview = '将启用 飞书 · 蓝湖原型';
    await onboarding.getByText(preview, { exact: true }).waitFor();
    await onboarding.getByRole('button', { name:'先以最小工作台进入' }).click();
    await fresh.reload();
    await fresh.getByRole('button', { name: /切换项目/ }).getByText('首次体验').waitFor();
    assert.equal(await onboarding.count(), 0);
    await fresh.getByRole('navigation', { name:'工作台主导航' }).getByRole('button', { name:'设置', exact:true }).click();
    await fresh.getByRole('button', { name:'重新引导' }).click();
    await onboarding.waitFor();
  } finally {
    await fresh.close();
  }

  for (const [userAgent, nativeLabel, nativeAvailable] of [
    ['Mozilla/5.0 (Windows NT 10.0)', /Windows-MCP/, true],
    ['Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', /Peekaboo/, true],
    ['Mozilla/5.0 (X11; Linux x86_64)', '桌面原生操控 MCP', false],
  ]) {
    const setup = await browser.newPage({ userAgent });
    try {
      await setup.addInitScript(() => localStorage.setItem('quiteer-loom:workspaces', JSON.stringify([
        { id:'ui-fixture', name:'UI Fixture', path:'/tmp/ui-fixture', sources:[] },
      ])));
      await setup.goto('http://127.0.0.1:' + server.httpServer.address().port + '/?project=/tmp/ui-fixture');
      await setup.getByRole('button', { name: '工具', exact: true }).click();
      await setup.getByRole('button', { name: 'AI 接入与技能' }).click();
      await setup.getByText('MCP 端点', { exact: true }).click();
      const tools = setup.getByLabel('选择 AI 工具', { exact: true });
      const switches = setup.locator('section.page-content .record-list').getByRole('switch');
      const names = () => switches.evaluateAll(items => items.map(item => item.getAttribute('aria-label')));
      await tools.getByText(/^Claude Code/).click();
      const labels = await names();
      assert.equal(labels.length, 9);
      for (const label of [/^Antigravity/, /^OpenAI Codex/, /^Cursor/, /^DSH$/]) {
        await tools.getByText(label).click();
        assert.deepEqual(await names(), labels);
      }
      const native = setup.getByRole('switch', { name: nativeLabel });
      assert.equal(await native.isEnabled(), nativeAvailable);
      const diagnostics = setup.getByRole('switch', { name: '实时检查代码' });
      await diagnostics.click();
      assert.equal(await diagnostics.getAttribute('aria-checked'), 'false');
      if (nativeAvailable) {
        await native.click();
        assert.equal(await native.getAttribute('aria-checked'), 'false');
      }
      assert.equal(await switches.count(), 9);
      const guidance = setup.getByRole('switch', { name: 'Modern Web Guidance' });
      await guidance.click();
      assert.equal(await setup.getByText('可选增强：安装 Modern Web Guidance Skill', { exact: true }).count(), 0);
      await setup.getByRole('button', { name: '全部开启' }).click();
      await setup.getByText((nativeAvailable ? '9' : '8') + ' / 9 已开启', { exact: true }).waitFor();
      await setup.getByText('可选增强：安装 Modern Web Guidance Skill', { exact: true }).waitFor();
    } finally {
      await setup.close();
    }
  }
} finally {
  await browser?.close();
  await new Promise(resolve => server.httpServer.close(resolve));
}
