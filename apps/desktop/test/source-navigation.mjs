// Run from the repository root against the existing desktop dist.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { chromium } from 'playwright-core';
import { preview } from 'vite';

let server, browser, origin;
before(async () => {
  server = await preview({ root: 'apps/desktop', configFile: false, preview: { host: '127.0.0.1', port: 0 } });
  origin = 'http://127.0.0.1:' + server.httpServer.address().port;
  browser = await chromium.launch({ executablePath: process.env.QUITEER_BROWSER_PATH || process.env.CHROMIUM_PATH });
});
after(async () => {
  await browser?.close();
  if (server) await new Promise(resolve => server.httpServer.close(resolve));
});

const apple = '/tmp/Apple';
const pear = '/tmp/Pear';
const groups = [{ name: '水果', folders: [apple, pear] }, { name: '梨', folders: [pear] }];
const kinds = ['feishu-table', 'lanhu', 'api-doc', 'mastergo', 'scenario', 'custom'];
const ok = result => JSON.stringify({ ok: true, result });

async function desktop(t, invoke, { userAgent, workspaces = groups } = {}) {
  const page = await browser.newPage({ userAgent });
  page.setDefaultTimeout(6000);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.route('**/*', route => {
    if (new URL(route.request().url()).origin === origin) return route.continue();
    errors.push('Unexpected external request');
    return route.abort();
  });
  t.after(async () => {
    await page.close();
    assert.deepEqual(errors, []);
  });
  const settings = {};
  const calls = [];
  await page.exposeFunction('fixture', (cmd, args = {}) => {
    calls.push([cmd, args]);
    const reply = invoke?.(cmd, args);
    if (reply !== undefined) return reply;
    switch (cmd) {
      case 'db_get_all_settings': return JSON.stringify(settings);
      case 'db_set_setting': settings[args.key] = args.value; return;
      case 'manage_operation_history': {
        const request = JSON.parse(args.request);
        if (request.action === 'directory-workspaces' && !request.edit) return JSON.stringify(workspaces);
        break;
      }
      case 'validate_workspace_directory': return JSON.stringify({ path: args.path });
      case 'query_daemon_health': return ok({ pid: 1, projectHash: 'fixture' });
      case 'query_todos': return ok({ todos: [] });
      case 'plugin_list': return [
        { id: 'quiteer-plugin-feishu-tables', name: '飞书', scope: 'global', enabled: true },
        { id: 'lanhu-design', name: '蓝湖', scope: 'global', enabled: true },
        { id: 'ai-harness', name: 'AI 接入', scope: 'project', enabled: true },
      ];
      case 'plugin_doctor': return { ok: true, result: { checks: [{ key: 'fixture', status: 'pass' }] } };
      case 'get_feishu_session_status': return '{"loggedIn":false,"cliInstalled":true}';
      case 'global_sources':
        if (JSON.parse(args.requestJson).action === 'list') return ok({ entries: [] });
        break;
      case 'configure_harness': return '{"enabled":false,"project":"","agents":[],"errors":[]}';
      case 'check_desktop_update': return { status: 'current', current: '0.0.0-test' };
      case 'update_tray_status': return;
    }
    errors.push('Unexpected bridge command ' + cmd);
    throw new Error('Unexpected bridge command ' + cmd);
  });
  await page.addInitScript(() => {
    window.__TAURI_INTERNALS__ = { transformCallback: () => 1, invoke: window.fixture };
  });
  await page.goto(origin);
  const nav = page.getByRole('navigation', { name: '工作台主导航' });
  const link = name => nav.getByRole('link', { name, exact: true });
  const button = name => page.getByRole('button', { name, exact: true });
  const text = name => page.getByText(name, { exact: true });
  const pick = async (name, group = '水果') => {
    await button('选择工作区').click();
    await page.getByRole('group', { name: group, exact: true }).getByRole('menuitem', { name, exact: true }).click();
  };
  await page.getByRole('heading', { name: '工作台', exact: true }).waitFor();
  await page.getByRole('link', { name: '工作区 ' + workspaces.length, exact: true }).waitFor();
  return { page, nav, link, button, text, pick, settings, calls };
}

function repositories() {
  return Object.fromEntries([apple, pear].map(root => [root, kinds.map(kind => ({
    kind, alias: kind, label: kind, releaseVersion: 'v1',
    url: kind === 'feishu-table' ? 'https://demo.feishu.cn/base' + root : 'https://example.invalid' + root + '/' + kind,
  }))]));
}

test('source categories keep equal aliases distinct and scope reads, login and edits to their owner', async t => {
  const sources = repositories();
  const original = structuredClone(sources);
  const entries = [];
  const writes = [];
  const { page, nav, link, button, text, pick, settings, calls } = await desktop(t, (cmd, args) => {
    const { projectRoot, alias } = args;
    switch (cmd) {
      case 'query_sources': return ok({ sources: sources[projectRoot] });
      case 'manage_lanhu_catalog': return ok({ catalog: null });
      case 'workspace_document_login':
        if (args.action === 'status') return ok({ compactText: projectRoot === pear ? '已保存本机登录' : '未保存登录' });
        break;
      case 'pull_workspace_source': {
        const item = sources[projectRoot]?.find(source => source.alias === alias);
        if (item) return ok({ compactText: projectRoot + ' / ' + item.label });
        break;
      }
      case 'save_workspace_source': {
        const item = JSON.parse(args.sourceJson);
        writes.push([cmd, projectRoot, item]);
        sources[projectRoot].push(item);
        return ok(sources[projectRoot]);
      }
      case 'remove_workspace_source':
        writes.push([cmd, projectRoot, alias]);
        sources[projectRoot] = sources[projectRoot].filter(item => item.alias !== alias);
        return ok(sources[projectRoot]);
      case 'global_sources': {
        const request = JSON.parse(args.requestJson);
        if (request.action === 'list') return ok({ entries });
        if (request.action === 'inspect' && request.id === 'shared' && request.revision === 7) {
          if (request.op === 'status') return ok({ compactText: '未保存登录' });
          if (request.op === 'read') return ok({ compactText: '全局正文' });
        }
        writes.push(request);
        if (request.action === 'save') entries.push({ ...request.entry, id: 'shared', revision: 7 });
        if (request.action === 'remove') entries.length = 0;
        return ok({ entries });
      }
    }
  });
  assert.equal(await nav.getByRole('button', { name: /切换项目/ }).count(), 0);
  assert.equal(await page.getByRole('combobox', { name: '切换仓库' }).count(), 0);
  assert.deepEqual(await nav.locator('#library-pages').getByRole('link').allTextContents(), ['接口文档', 'MasterGo', '其他']);
  const picker = name => page.getByRole('combobox', { name: '选择' + name + '资料源', exact: true });
  const options = page.getByRole('listbox').getByRole('option');
  const selectGroup = () => pick('选择整个工作区 水果');
  const categories = [
    ['飞书', ['feishu-table']], ['蓝湖', ['lanhu']], ['MasterGo', ['mastergo']],
    ['其他', ['scenario', 'custom']], ['接口文档', ['api-doc']],
  ];
  for (const [name, category] of categories) {
    await link(name).click();
    const combo = picker(name);
    await combo.getByText('暂无资料源…').waitFor();
    assert.equal(await button('重置').count(), 0);
    assert.equal(await page.getByRole('heading', { name: '飞书连接与多维表格' }).count(), name === '飞书' ? 1 : 0);
    const start = calls.length;
    await selectGroup();
    await button('选择工作区').getByText('水果 · 全部 2 个目录').waitFor();
    const expected = ['Apple', 'Pear'].flatMap(owner => category.map(kind => owner + ' · ' + kind));
    await combo.getByText(expected[0], { exact: true }).waitFor();
    assert.deepEqual(calls.slice(start).filter(([cmd]) => cmd === 'query_sources').map(([, args]) => args.projectRoot), [apple, pear]);
    await combo.click();
    await options.first().waitFor();
    assert.deepEqual(await options.allTextContents(), expected);
    await page.keyboard.press('Escape');
    await combo.and(page.locator(':focus')).waitFor();
    await button('添加').click();
    const target = page.getByLabel('资料源保存仓库');
    assert.equal(await target.inputValue(), '');
    assert.equal(await button('保存').isDisabled(), true);
    assert.deepEqual(await target.locator('option').allTextContents(), ['选择保存仓库', 'Apple', 'Pear']);
    await button('取消').click();
    await target.waitFor({ state: 'detached' });
  }
  assert.deepEqual(writes, []);
  const combo = picker('接口文档');
  await button('更多操作').click();
  await button('管理资料源 (2)').click();
  const results = page.locator('div.grid').filter({ has: text('Pear · api-doc') });
  assert.deepEqual(await results.locator('span').allTextContents(), ['Apple · api-doc', 'Pear · api-doc']);
  await page.getByPlaceholder('筛选资料源…').fill('Pear');
  assert.deepEqual(await results.locator('span').allTextContents(), ['Pear · api-doc']);
  await results.getByText('Pear · api-doc').click();
  await combo.getByText('Pear · api-doc').waitFor();
  await text(pear + ' / api-doc').waitFor();
  await text('已保存本机登录').waitFor();
  const loginChecks = calls.filter(([cmd]) => cmd === 'workspace_document_login').length;
  await button('检查状态').click();
  await text('已保存本机登录').waitFor();
  assert.deepEqual(calls.filter(([cmd]) => cmd === 'workspace_document_login').slice(loginChecks),
    [['workspace_document_login', { projectRoot: pear, alias: 'api-doc', action: 'status' }]]);
  const remove = async label => {
    await button('更多操作').click();
    await button('移除当前资料源').click();
    await page.getByRole('dialog', { name: '确认移除资料源' }).getByText(label, { exact: false }).waitFor();
  };
  await remove('Pear · api-doc');
  await button('取消').click();
  await page.getByRole('dialog').waitFor({ state: 'hidden' });
  assert.deepEqual(writes, []);
  await remove('Pear · api-doc');
  await button('确认移除').click();
  await combo.getByText('Apple · api-doc').waitFor();
  await text('未保存登录').waitFor();
  assert.deepEqual(writes, [['remove_workspace_source', pear, 'api-doc']]);
  assert.deepEqual(sources[apple], original[apple]);

  // Replace the removed source with the same alias as Apple's, explicitly targeting Pear.
  const fill = async label => {
    await button('添加').click();
    await page.getByPlaceholder(/显示名称/).fill(label);
    await page.getByPlaceholder('别名（可选）').fill('api-doc');
    await page.getByPlaceholder('粘贴接口文档链接…').fill('https://example.invalid/openapi');
  };
  await fill('新增接口');
  const target = page.getByLabel('资料源保存仓库');
  await target.selectOption(apple);
  await button('保存').click();
  await text('已有同名资料源，请更换别名。').waitFor();
  assert.equal(writes.length, 1);
  await target.selectOption(pear);
  await button('保存').click();
  await combo.getByText('Pear · 新增接口').waitFor();
  const source = { alias: 'api-doc', label: '新增接口', url: 'https://example.invalid/openapi',
    kind: 'api-doc', pluginId: 'builtin-document', releaseVersion: 'unassigned' };
  assert.deepEqual(writes[1], ['save_workspace_source', pear, { ...source, caller: 'desktop' }]);
  assert.deepEqual(sources[apple], original[apple]);
  assert.deepEqual(sources[pear], [...original[pear].filter(item => item.alias !== 'api-doc'), { ...source, caller: 'desktop' }]);
  await text(pear + ' / 新增接口').waitFor();
  const refreshStart = calls.length;
  await button('刷新资料源').click();
  assert.deepEqual(calls.slice(refreshStart).filter(([cmd]) => cmd === 'query_sources').map(([, args]) => args.projectRoot), [apple, pear]);
  await text(pear + ' / 新增接口').waitFor();
  await pick(apple);
  await combo.getByText('api-doc', { exact: true }).waitFor();
  await text(apple + ' / api-doc').waitFor();
  await pick('选择整个工作区 梨', '梨');
  await combo.getByText('Pear · 新增接口').waitFor();
  await combo.click();
  await options.first().waitFor();
  assert.deepEqual(await options.allTextContents(), ['Pear · 新增接口']);
  await page.keyboard.press('Escape');
  await button('重置').click();
  await text('暂无资料源，可点击「添加」登记链接。').waitFor();
  assert.deepEqual(settings, {});
  await fill('共享接口');
  await text('接口文档 · 全局').waitFor();
  await button('保存').click();
  await combo.getByText('共享接口 (全局)').waitFor();
  await text('全局正文').waitFor();
  assert.deepEqual(writes[2], { action: 'save', entry: { source: { ...source, label: '共享接口' },
    global: true, projects: [], groups: [], agentProjects: [], agentGroups: [] } });
  await selectGroup();
  await combo.getByText('Apple · api-doc').waitFor();
  await combo.click();
  await options.first().waitFor();
  assert.deepEqual(await options.allTextContents(), ['Apple · api-doc', 'Pear · 新增接口', '共享接口 (全局)']);
  await options.getByText('共享接口 (全局)').click();
  await text('全局资料库 · 站点登录').waitFor();
  await text('全局正文').waitFor();
  await remove('共享接口');
  await button('确认移除').click();
  await combo.getByText('Apple · api-doc').waitFor();
  assert.deepEqual(writes.slice(3), [{ action: 'remove', id: 'shared', revision: 7, confirmed: true }]);
  assert.deepEqual(settings, {});
});

test('Feishu links use the selected repository and task details survive closing the comment dialog', async t => {
  const sources = repositories();
  let authMode;
  const { page, link, button, text, pick, calls, settings } = await desktop(t, (cmd, args) => {
    if (cmd === 'query_sources') return ok({ sources: sources[args.projectRoot] });
    if (cmd === 'get_feishu_session_status' && authMode) return JSON.stringify({ loggedIn: true, authMode });
    if (cmd === 'feishu_table' && args.action === 'list') {
      return JSON.stringify({ id: 'table', kind: 'bitable', title: '梨项目进度', fields: [], rows: [] });
    }
    if (cmd === 'feishu_tasks_read' && args.action === 'list') {
      const task = { task_guid: 'row-1', title: '任务弹窗测试', tasklists: ['验收'], status: 'open' };
      return JSON.stringify({ ok: true, data: { tasks: args.status === 'open' ? [task] : [], tasklists: [] } });
    }
    if (cmd === 'feishu_tasks_read' && args.action === 'show' && args.taskGuid === 'row-1') {
      return JSON.stringify({ ok: true, data: { task: { description: '详情正文' }, comments: [{ id: '1', content: '查看评论' }] } });
    }
    if (cmd === 'feishu_table' && args.action === 'web-tasks') {
      return JSON.stringify({ tasks: [{ title: '任务弹窗测试', status: 'open' }, { title: '已验收', status: 'completed' }], warnings: [] });
    }
  });
  await link('飞书').click();
  await pick('选择整个工作区 水果');
  await button('飞书 CLI 扫码授权').waitFor();
  assert.equal(await button('刷新任务').count(), 0);
  assert.equal(calls.some(([cmd]) => cmd === 'feishu_tasks_read'), false);
  authMode = 'lark-cli';
  await button('刷新状态').click();
  await text('已连接').waitFor();
  const combo = page.getByRole('combobox', { name: '选择飞书资料源' });
  await combo.click();
  await page.getByRole('option', { name: 'Pear · feishu-table', exact: true }).click();
  await button('打开链接').click();
  await text('梨项目进度').waitFor();
  await text('当前链接所属仓库 · Pear').waitFor();
  assert.deepEqual(calls.filter(([cmd]) => cmd === 'feishu_table').map(([, args]) => [args.action, args.projectRoot, args.url]),
    [['list', pear, 'https://demo.feishu.cn/base/tmp/Pear']]);
  const title = text('任务弹窗测试');
  await text('详情正文').waitFor();
  await title.click();
  await text('查看评论').waitFor({ state: 'hidden' });
  await title.click();
  await text('查看评论').waitFor();
  const popup = page.getByRole('dialog', { name: '追加飞书任务评论' });
  assert.equal(await popup.count(), 0);
  for (const close of [() => page.keyboard.press('Escape'), () => button('关闭').click()]) {
    await button('评论').click();
    await popup.getByText('任务弹窗测试').waitFor();
    await popup.getByRole('textbox').fill('取消后不发送');
    await close();
    await popup.waitFor({ state: 'hidden' });
    await text('查看评论').waitFor();
    await combo.getByText('Pear · feishu-table').waitFor();
  }
  assert.equal(calls.some(([cmd]) => cmd === 'feishu_tasks_comment'), false);
  authMode = 'web';
  await button('刷新状态').click();
  await button('读取任务').click();
  const search = page.getByPlaceholder('搜索任务或负责人');
  await search.fill('弹窗');
  await title.waitFor();
  assert.equal(await text('已验收').count(), 0);
  await button('粘贴选区').click();
  await page.getByRole('dialog', { name: '粘贴多维表格选区' }).waitFor();
  await page.keyboard.press('Escape');
  await page.getByRole('dialog').waitFor({ state: 'hidden' });
  assert.equal(await search.inputValue(), '弹窗');
  assert.equal(await button('评论').count(), 0);
  assert.equal(await button('新增记录').count(), 0);
  await search.clear();
  await text('已验收').waitFor();
  await link('插件').click();
  await page.getByRole('heading', { name: '工具与插件市场' }).waitFor();
  const before = calls.filter(([cmd]) => cmd === 'plugin_list').length;
  await page.locator('main').getByRole('button', { name: '刷新', exact: true }).click();
  assert.equal(calls.filter(([cmd]) => cmd === 'plugin_list').length, before + 1);
  await text('2 个插件入口 · 2 个已启用').waitFor();
  assert.equal(await text('AI 接入').count(), 0);
  assert.equal(await page.getByRole('heading', { name: /任务包列表/ }).count(), 0);
  assert.equal(await page.getByRole('button', { name: /管理资料源/ }).count(), 0);
  await link('飞书').click();
  await combo.getByText('暂无资料源…').waitFor();
  assert.equal(await button('重置').count(), 0);
  assert.deepEqual(settings, {});
});

test('global todos, command palette, workspace settings and theme stay independent of source selection', async t => {
  const todos = [0, 1, 2].map(i => ({ id: 'T-' + i, title: '任务' + i, revision: i, status: 'pending' }));
  const { page, link, button, text, calls, settings } = await desktop(t, (cmd, args) => {
    if (cmd === 'query_todos') return ok({ todos });
    if (cmd === 'edit_todo') {
      const row = todos.find(todo => todo.id === args.id);
      row.status = args.status;
      return ok(row);
    }
    if (cmd === 'run_startup_self_check') return '{"ok":true,"items":[]}';
    if (cmd === 'db_get_stats') return 'null';
  });
  await link('待办').click();
  const tab = name => page.getByRole('tab', { name, exact: true });
  await tab('待完成 (3)').waitFor();
  assert.equal(await button('标为已完成').count(), 3);
  const search = page.getByPlaceholder('搜索待办标题或内容…');
  await search.fill('任务2');
  await button('标为已完成').click();
  await tab('已完成 (1)').click();
  await text('任务2').waitFor();
  assert.deepEqual(calls.filter(([cmd]) => cmd === 'edit_todo'), [['edit_todo', { id: 'T-2', expectedRevision: 2, status: 'done' }]]);
  await search.clear();
  await tab('全部 (3)').click();
  assert.equal(await button('标为已完成').count(), 2);
  assert.equal(await button('标为未完成').count(), 1);
  assert.deepEqual(todos.map(row => row.status), ['pending', 'pending', 'done']);
  await button('图文新建').click();
  const composer = page.getByRole('dialog', { name: /新建待办/ });
  await composer.waitFor();
  assert.equal(await composer.getByRole('combobox', { name: '待办归属' }).count(), 0);
  await page.keyboard.press('Escape');
  await composer.waitFor({ state: 'hidden' });
  assert.equal(calls.some(([cmd]) => cmd === 'create_todo'), false);
  await page.keyboard.press('Control+k');
  const palette = page.getByRole('dialog', { name: '快速跳转命令面板' });
  const command = palette.getByRole('textbox');
  await command.and(page.locator(':focus')).waitFor();
  await command.fill('操作记录');
  await palette.getByText('没有匹配的命令').waitFor();
  await command.press('Enter');
  assert.equal(await palette.isVisible(), true);
  await command.fill('资料 ·');
  assert.deepEqual(await palette.getByRole('button').allTextContents(), [
    '页面资料 · 接口文档/library/api-doc', '页面资料 · MasterGo/library/mastergo', '页面资料 · 其他/library/other',
  ]);
  await command.press('ArrowDown');
  await command.press('Enter');
  await palette.waitFor({ state: 'hidden' });
  await page.waitForURL(origin + '/#/library/mastergo');
  await page.getByRole('combobox', { name: '选择MasterGo资料源' }).waitFor();
  await page.getByRole('button', { name: /命令面板/ }).click();
  await command.fill('设置 · 自检');
  await command.press('Enter');
  await button('切换为浅色').click();
  const background = () => page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--bg').trim());
  assert.equal(await background(), '#f6f8fa');
  await button('切换为深色').click();
  assert.equal(await background(), '#07080a');
  await tab('工作区').click();
  await page.waitForURL(origin + '/#/settings?tab=workspaces');
  await page.getByTitle('水果', { exact: true }).click();
  await text('已添加目录 · 2').waitFor();
  await link('工作台').click();
  await page.getByRole('heading', { name: '待办清单' }).waitFor();
  await button('完成待办 任务1').waitFor();
  assert.equal(await button('完成待办 任务2').count(), 0);
  assert.equal(await link('Git 安全').count(), 0);
  assert.deepEqual(settings, { theme: 'dark' });
});

test('fresh desktop has no implicit workspace or preset and cancelling the role wizard enables nothing', async t => {
  const { page, link, button, calls, settings } = await desktop(t, undefined, { workspaces: [] });
  const wizard = page.getByRole('dialog', { name: '按角色一键装配插件' });
  assert.equal(await wizard.count(), 0);
  await link('接口文档').click();
  await button('选择工作区').click();
  await page.getByText('请在「设置 → 工作区」添加目录。').waitFor();
  assert.equal(await page.getByRole('menuitem').count(), 0);
  await page.keyboard.press('Escape');
  await link('插件').click();
  await button('角色向导').click();
  const qa = wizard.getByRole('button', { name: /测试验收/ });
  await qa.click();
  await qa.getByText('飞书、蓝湖、Web/Electron 验收与端口雷达', { exact: true }).waitFor();
  await qa.getByText('4 插件', { exact: true }).waitFor();
  await button('取消').click();
  await wizard.waitFor({ state: 'hidden' });
  await page.reload();
  await button('角色向导').waitFor();
  assert.equal(await wizard.count(), 0);
  await button('角色向导').click();
  await wizard.waitFor();
  assert.equal(await wizard.getByText(/AI 接入/).count(), 0);
  assert.equal(calls.some(([cmd]) => cmd === 'plugin_enable' || cmd === 'query_sources'), false);
  assert.deepEqual(settings, {});
});

for (const platform of ['Windows NT 10.0', 'Macintosh; Intel Mac OS X 10_15_7', 'X11; Linux x86_64']) {
  test('AI settings and optional skills remain separate from source directories on ' + platform, async t => {
    const agents = ['claude-code', 'codex', 'antigravity', 'cursor', 'deepseek', 'workbuddy'];
    let connected = [...agents];
    let installed = false;
    const { page, link, button, text, calls, pick, settings } = await desktop(t, (cmd, args) => {
      if (cmd === 'detect_installed_agents') return JSON.stringify(Object.fromEntries(agents.map(id => [id, true])));
      if (cmd === 'configure_harness') {
        if (args.action === 'disconnect:codex') connected = connected.filter(id => id !== 'codex');
        if (args.action === 'connect:codex') connected.push('codex');
        return JSON.stringify({ enabled: true, project: '', agents: connected, errors: [] });
      }
      if (cmd === 'detect_runtime_prereqs') return '{}';
      if (cmd === 'run_project_preflight') return '{"exists":true,"hasTsconfig":true}';
      if (cmd === 'read_project_rules') return '{"content":"","files":[]}';
      if (cmd === 'list_installed_skills') return JSON.stringify(args.catalogScope ? [{
        id: 'modern-web-guidance', installed: installed ? ['codex'] : [], missing: installed ? [] : ['codex'], canInstall: !installed,
      }] : []);
      if (cmd === 'install_curated_skill') {
        installed = true;
        return '{"installed":true,"paths":["/tmp/fixture/modern-web-guidance"]}';
      }
    }, { userAgent: 'Mozilla/5.0 (' + platform + ')' });
    await page.goto(origin + '/#/tools/ai-harness');
    await page.waitForURL(origin + '/#/settings?tab=harness');
    await text('已启用 (6)').waitFor();
    for (const name of ['Claude Code', 'Codex CLI', 'Antigravity (Gemini)', 'Cursor', 'DeepSeek Harness', 'WorkBuddy']) {
      await text(name).waitFor();
    }
    assert.equal(await button('断开').count(), 6);
    await pick(pear);
    await page.getByTitle(pear, { exact: true }).waitFor();
    const codex = text('Codex CLI').locator('../..');
    await codex.getByRole('button', { name: '断开' }).click();
    await button('取消').click();
    await button('关闭自动接入').click();
    await button('取消').click();
    const harness = () => calls.filter(([cmd]) => cmd === 'configure_harness').map(([, args]) => [args.action, args.project]);
    assert.deepEqual(harness(), [['sync', ''], ['status', '']]);
    await codex.getByRole('button', { name: '断开' }).click();
    await button('确认断开').click();
    await text('已启用 (5)').waitFor();
    await codex.getByRole('button', { name: '接入' }).click();
    await text('已启用 (6)').waitFor();
    assert.deepEqual(harness().slice(2), [['disconnect:codex', ''], ['connect:codex', '']]);
    assert.equal(await text('实时检查代码').count(), 0);
    await link('插件').click();
    await page.getByRole('tab', { name: 'Skills 技能' }).click();
    await button('官方精选市场 (9)').click();
    await text('Modern Web Guidance').waitFor();
    assert.equal(installed, false);
    await button('安装').click();
    await text('已安装').waitFor();
    assert.deepEqual(calls.filter(([cmd]) => cmd === 'install_curated_skill').map(([, args]) => args), [{
      projectRoot: '', source: 'GoogleChrome/modern-web-guidance', skillFlag: 'modern-web-guidance', globalScope: true,
    }]);
    assert.deepEqual(settings, {});
  });
}
