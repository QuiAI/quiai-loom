// Build the desktop and toolchain first. Use CHROMIUM_PATH for a system browser.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { preview } from 'vite';
import { chromium } from 'playwright-core';

test('workspace folders fill the plugin draft and stay local to each tool', async t => {
  const home = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'loom-picker-'));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const env = { ...process.env, HOME: home, USERPROFILE: home, SHADOW_TOOLCHAIN_CACHE_DIR: path.join(home, 'cache') };
  const cli = (...args) => JSON.parse(execFileSync(process.execPath,
    ['modules/toolchain/dist/cli/daemon-cli.js', 'workspaces', 'folders', ...args], { env })).result;
  const [a, b, c] = ['frontend', 'backend', '共享 目录'].map(dir => path.join(home, dir));
  for (const dir of [a, b, c]) fs.mkdirSync(dir);
  fs.writeFileSync(path.join(a, 'main.ts'), 'import { findContact } from "@demo/backend";\nexport function openPanel() { findContact() }');
  fs.writeFileSync(path.join(b, 'index.ts'), 'export function findContact() {}');
  fs.writeFileSync(path.join(b, 'package.json'), '{"name":"@demo/backend"}');
  const before = [a, b, c].map(dir => fs.readdirSync(dir));
  const server = await preview({ root: 'apps/desktop', preview: { host: '127.0.0.1', port: 0 } });
  t.after(() => server.httpServer.close());
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 900, height: 640 } });
  page.setDefaultTimeout(8000);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  const settings = { theme: 'light' };
  const picks = [[], [a, b, a], [], [a, b, b, c]];
  const calls = [];
  await page.exposeFunction('workspaceInvoke', async (cmd, args = {}) => {
    calls.push([cmd, args]);
    if (cmd === 'configure_harness') return '{"enabled":true,"project":"","agents":["codex"],"errors":[]}';
    if (cmd === 'detect_installed_agents') return '{"codex":true}';
    if (cmd === 'read_project_rules') return '{"content":"","files":[]}';
    if (cmd === 'list_installed_skills') return '[]';
    if (cmd === 'get_feishu_session_status') return '{"loggedIn":false,"cliInstalled":true}';
    if (cmd === 'start_feishu_qr_login' && args.mode === 'lark-cli') throw new Error('飞书 CLI 安装失败');
    if (cmd === 'start_feishu_qr_login') return '{"loggedIn":true,"authMode":"web","userName":"飞书网页版"}';
    if (cmd === 'feishu_table' && args.action === 'list') return '{"id":"table","kind":"bitable","title":"进度","fields":[],"rows":[]}';
    if (cmd === 'feishu_table' && args.action === 'web-tasks') return JSON.stringify({
      tasks: [{ title: '核对接口字段', status: 'open', assignee: '小周', due: '明天' },
        { title: '补充设计说明', status: 'completed' }], warnings: ['仅包含当前网页视图中的任务。'],
    });
    if (cmd === 'feishu_table' && args.action === 'web-read' && args.url.includes('/base/')) return JSON.stringify({
      id: 'web-grid', kind: 'bitable', title: '项目排期',
      fields: [{ key: 'title', label: '事项', type: 'readonly' }, { key: 'state', label: '进度', type: 'readonly' }],
      rows: [{ id: 'a', values: { title: '联调', state: '跟进中' } }, { id: 'b', values: { title: '验收', state: '未开始' } }],
      warnings: ['仅包含当前网页视图。'],
    });
    if (cmd === 'feishu_table' && args.action === 'web-read') return '{"id":"web","kind":"web","fields":[],"rows":[],"content":"测试文档正文"}';
    if (cmd === 'global_sources') return '{"ok":true,"result":{"entries":[]}}';
    if (cmd === 'run_project_preflight') return '{"exists":true,"hasTsconfig":true}';
    if (cmd === 'query_telemetry') return '{"ok":true,"result":{"totalCalls":3,"events":[]}}';
    if (cmd === 'query_sources') return JSON.stringify({ ok: true, result: { sources: [
      { alias: '进度', url: 'https://demo.feishu.cn/base/' + path.basename(args.projectRoot), kind: 'feishu-table' },
    ] } });
    if (cmd === 'db_get_all_settings') return JSON.stringify(settings);
    if (cmd === 'db_set_setting') { settings[args.key] = args.value; return; }
    if (cmd === 'validate_workspace_directory') return JSON.stringify({ path: args.path });
    if (cmd === 'pick_workspace_directories') return picks.shift();
    if (cmd === 'manage_operation_history') {
      const request = JSON.parse(args.request);
      if (['workspace-graph', 'directory-workspaces', 'recent-directories'].includes(request.action)) {
        return execFileSync(process.execPath, ['modules/toolchain/dist/cli/daemon-cli.js', 'history', '--input', '-'],
          { env, input: args.request, encoding: 'utf8' });
      }
      if (request.action === 'list' && request.project === a) {
        return JSON.stringify({ items: [{ id: 'filtered', action: '前端操作', status: 'success', at: 1 }], page: 0, total: 1 });
      }
      return '{"items":[],"page":0,"total":0}';
    }
    if (cmd === 'plugin_data' && args.id === 'codegraph') return args.projectRoot === a
      ? { ok: true, result: { built: true, stale: false, nodeCount: 7, edgeCount: 5, fileCount: 1 } }
      : { ok: false, code: 'CODEGRAPH_INCOMPLETE', message: '测试仓库无法建图' };
    if (cmd === 'plugin_list') return [
      { id: 'codegraph', name: 'CodeGraph CLI', scope: 'project', enabled: !!args.projectRoot },
      { id: 'graphify', name: 'Graphify', scope: 'project', enabled: false },
      { id: 'ai-harness', name: 'AI 接入', scope: 'project', enabled: true },
      { id: 'git-safety', name: 'Git 安全', scope: 'project', enabled: false },
      { id: 'dbhub', name: 'DBHub', scope: 'global', enabled: false },
      { id: 'lanhu-design', name: '蓝湖', scope: 'global', enabled: true },
      { id: 'quiteer-plugin-feishu-tables', name: '飞书', scope: 'global', enabled: true },
    ];
    if (cmd === 'query_daemon_health') return '{"ok":true,"result":{"projectHash":"fixture","pid":1}}';
    if (cmd === 'query_todos') return '{"ok":true,"result":{"todos":[]}}';
    if (cmd === 'list_git_worktrees' || cmd === 'list_safety_snapshots' || cmd === 'scan_listening_ports') return '[]';
    return '{}';
  });
  await page.addInitScript(() => {
    window.__TAURI_INTERNALS__ = { transformCallback: () => 1, invoke: window.workspaceInvoke };
  });
  const go = hash => page.goto(server.resolvedUrls.local[0] + '#/' + hash);
  const button = name => page.getByRole('button', { name, exact: true });
  const open = () => button('选择工作区').click();
  const tab = name => page.getByRole('tab', { name, exact: true });
  const select = dir => page.getByRole('menuitem', { name: dir, exact: true }).click();
  await go('');
  await page.locator('main .spotlight-card').first().hover();
  await page.getByRole('link', { name: '工作区 0' }).click();
  await tab('工作区').waitFor();
  assert.equal(await page.getByRole('link', { name: '工作区', exact: true }).count(), 0);
  assert.equal(calls.filter(([cmd, args]) => cmd === 'configure_harness' && args.action === 'sync' && args.project === '').length, 1);
  await button('添加目录').click();
  assert.equal(await button('创建工作区').isDisabled(), true);
  await button('添加目录').click();
  await page.getByText('已选目录 · 2').waitFor();
  assert.equal(await page.getByLabel('工作区名称').inputValue(), 'frontend');
  assert.deepEqual(cli('list'), []);
  await button('取消选择 ' + b).click();
  await page.getByLabel('工作区名称').fill('商城');
  await button('创建工作区').click();
  await page.getByText('已添加目录 · 1').waitFor();
  await button('添加目录').click();
  assert.deepEqual(cli('list'), [{ name: '商城', folders: [a] }]);
  await button('添加目录').click();
  await page.getByText('已添加目录 · 3').waitFor();
  assert.deepEqual(calls.filter(([cmd]) => cmd === 'pick_workspace_directories').map(([, args]) => args.initialDir), [null, null, a, a]);
  assert.deepEqual(calls.filter(([cmd]) => cmd === 'manage_operation_history')
    .map(([, args]) => JSON.parse(args.request).edit).filter(Boolean), [
    { op: 'create', name: '商城', folders: [a] }, { op: 'add', name: '商城', folders: [b, c] },
  ]);
  assert.deepEqual(cli('list'), [{ name: '商城', folders: [a, b, c] }]);
  await button('移除目录 ' + c).click();
  await button('确认移除').click();
  await page.getByText('已添加目录 · 2').waitFor();
  await button('移除目录 ' + b).click();
  await button('取消').click();
  assert.deepEqual(cli('list'), [{ name: '商城', folders: [a, b] }]);
  await go('tools/codegraph');
  await open();
  await select('选择整个工作区 商城');
  await button('分析跨仓关系').click();
  await page.getByText('findContact', { exact: true }).first().waitFor();
  await page.getByLabel('搜索跨仓关系').fill('openPanel');
  await page.getByText('main.ts:2', { exact: true }).waitFor();
  await page.getByText('index.ts:1', { exact: true }).waitFor();
  await button('批量启用').click();
  await button('确认启用').waitFor();
  await button('取消').click();
  await button('批量建图').click();
  await page.locator('[data-state="danger"]').waitFor();
  assert.equal(await page.locator('[data-state="ok"]').count(), 1);
  assert.deepEqual(calls.filter(([cmd, args]) => cmd === 'plugin_data' && args.id === 'codegraph').map(([, args]) => args.projectRoot), [a, b]);
  if (process.env.LOOM_SCREENSHOT_DIR) {
    await page.screenshot({ animations: 'disabled', path: path.join(process.env.LOOM_SCREENSHOT_DIR, 'workspace-graph.png') });
  }
  await button('backend').click();
  assert.equal(await page.locator('#plugin-directory').inputValue(), b);
  assert.equal(await button('批量建图').count(), 0);
  assert.deepEqual(settings, { theme: 'light' });
  await go('tools/git-safety');
  await open();
  await select('选择整个工作区 商城');
  await button('为全部仓库创建快照').click();
  await button('取消').click();
  assert.equal(calls.filter(([cmd]) => cmd === 'create_safety_snapshot').length, 0);
  await open();
  assert.equal(await page.getByRole('menuitem', { name: '管理工作区' }).count(), 0);
  await select(b);
  assert.equal(await page.locator('#plugin-directory').inputValue(), b);
  assert.deepEqual(settings, { theme: 'light' });
  await button('保存目录').click();
  await page.waitForFunction(() => document.querySelector('#plugin-directory')?.value && document.querySelector('#plugin-directory')?.disabled === false);
  assert.equal(settings['pluginDirectory.git-safety'], b);
  await go('monitor?tab=devops');
  await open();
  await select(a);
  await page.getByTitle(a, { exact: true }).waitFor();
  await button('重置').click();
  await page.getByTitle(b, { exact: true }).waitFor();
  await go('monitor');
  await open();
  await select('选择整个工作区 商城');
  await page.getByLabel('工作区汇总').getByText(b, { exact: true }).waitFor();
  await page.getByLabel('工作区汇总').getByText(a, { exact: true }).waitFor();
  await open();
  await select(a);
  await page.waitForFunction(dir => document.querySelector('[aria-label="监控目录"]')?.value === dir, a);
  await go('monitor?tab=history');
  await open();
  await select('选择整个工作区 商城');
  await page.getByLabel('工作区汇总').getByText(b, { exact: true }).waitFor();
  await page.getByLabel('工作区汇总').getByText(a, { exact: true }).waitFor();
  await open();
  await select(a);
  await page.getByTitle(a, { exact: true }).waitFor();
  await page.getByText('前端操作', { exact: true }).waitFor();
  await go('tools');
  await tab('插件市场').waitFor();
  assert.equal(await page.getByText('AI 接入', { exact: true }).count(), 0);
  assert.equal(await page.getByRole('tab').count(), 2);
  await go('tools/ai-harness');
  await button('关闭自动接入').waitFor();
  assert.match(page.url(), /#\/settings\?tab=harness$/);
  await page.getByText('已接入', { exact: true }).waitFor();
  if (process.env.LOOM_SCREENSHOT_DIR) {
    await page.screenshot({ animations: 'disabled', path: path.join(process.env.LOOM_SCREENSHOT_DIR, 'ai-settings.png') });
  }
  for (const name of ['断开', '关闭自动接入']) {
    await button(name).click();
    await button('取消').click();
  }
  assert.ok(!calls.some(([cmd, args]) => cmd === 'configure_harness' && ['disconnect:codex', 'off'].includes(args.action)));
  assert.equal(calls.filter(([cmd, args]) => cmd === 'configure_harness' && args.action === 'sync').length, 1);
  for (const route of ['tools?tab=skills', 'tools?tab=harness', 'library/api-doc', 'lanhu', 'feishu']) {
    await go(route);
    await button('选择工作区').waitFor();
    assert.equal(await button('重置').count(), 0, route);
    const start = calls.length;
    await open();
    if (route === 'feishu' && process.env.LOOM_SCREENSHOT_DIR) {
      await page.getByRole('menuitem', { name: '选择整个工作区 商城' }).waitFor();
      await page.screenshot({ animations: 'disabled', path: path.join(process.env.LOOM_SCREENSHOT_DIR, 'whole-workspace.png') });
    }
    await page.getByRole('menuitem', { name: '选择整个工作区 商城' }).getByText('商城', { exact: true }).click();
    await button('选择工作区').getByText('商城 · 全部 2 个目录').waitFor();
    if (route.startsWith('tools')) {
      for (const dir of [a, b]) await page.getByLabel('工作区汇总').getByText(dir, { exact: true }).waitFor();
    } else {
      if (route === 'feishu') {
        await page.getByRole('combobox', { name: '选择飞书资料源' }).click();
        await page.getByRole('option', { name: 'frontend · 进度' }).waitFor();
        await page.getByRole('option', { name: 'backend · 进度' }).click();
        await button('打开链接').click();
        await page.getByText('当前链接所属仓库 · backend').waitFor();
        assert.ok(calls.some(([cmd, args]) => cmd === 'feishu_table' && args.projectRoot === b && args.url.endsWith('/backend')));
        await button('添加').click();
        assert.equal(await page.getByLabel('资料源保存仓库').inputValue(), '');
      }
      for (const dir of [a, b]) assert.ok(calls.slice(start).some(([cmd, args]) => cmd === 'query_sources' && args.projectRoot === dir), route);
    }
    await open();
    await select(a);
    await page.getByRole('group', { name: '工作区仓库' }).waitFor({ state: 'detached' });
    await page.getByTitle(a, { exact: true }).waitFor();
    if (route === 'feishu') {
      const cliLogin = button('飞书 CLI 扫码授权');
      const webLogin = button('使用网页登录');
      await cliLogin.waitFor();
      await webLogin.waitFor();
      assert.ok((await cliLogin.boundingBox()).y < (await webLogin.boundingBox()).y);
      if (process.env.LOOM_SCREENSHOT_DIR) {
        await page.screenshot({ animations: 'disabled', path: path.join(process.env.LOOM_SCREENSHOT_DIR, 'feishu-web.png') });
      }
      await cliLogin.click();
      await page.getByText(/飞书 CLI 安装失败/).waitFor();
      assert.equal(calls.filter(([cmd]) => cmd === 'open_source_url').length, 0);
      await webLogin.click();
      await page.getByText('网页会话已保存', { exact: true }).waitFor();
      await page.getByPlaceholder(/粘贴飞书多维表格/).fill('https://demo.feishu.cn/docx/demo');
      await button('读取资料').click();
      await page.getByText('测试文档正文').waitFor();
      assert.equal(await button('新增记录').count(), 0);
      await page.getByPlaceholder(/粘贴飞书多维表格/).fill('https://demo.feishu.cn/base/demo?table=tbl&view=vew');
      await button('读取资料').click();
      await page.getByRole('cell', { name: '联调' }).waitFor();
      assert.equal(await button('新增记录').count(), 0);
      assert.equal(await button('编辑').count(), 0);
      await page.getByLabel('搜索表格内容').fill('验收');
      assert.equal(await page.getByRole('cell', { name: '联调' }).count(), 0);
      await page.getByLabel('搜索表格内容').clear();
      await button('读取任务').click();
      await page.getByText('核对接口字段', { exact: true }).waitFor();
      await page.getByText('小周 · 明天', { exact: true }).waitFor();
      if (process.env.LOOM_SCREENSHOT_DIR) {
        await page.screenshot({ animations: 'disabled', path: path.join(process.env.LOOM_SCREENSHOT_DIR, 'web-data.png') });
      }
      await button('已完成 1').click();
      await page.getByText('补充设计说明', { exact: true }).waitFor();
      assert.equal(await page.getByText('核对接口字段').count(), 0);
      await button('粘贴选区').click();
      await page.getByLabel('表格选区', {exact:true}).fill('事项\t进度\n测试选区\t已验证');
      await button('查看选区').click();
      await page.getByRole('cell', {name: '测试选区'}).waitFor();
      await button('退出登录').click();
      await button('取消').click();
      assert.deepEqual(calls.filter(([cmd]) => cmd === 'start_feishu_qr_login').map(([, args]) => args.mode), ['lark-cli', 'web']);
      assert.equal(calls.filter(([cmd]) => cmd === 'logout_feishu_session').length, 0);
    }
    if (route === 'tools?tab=harness') {
      assert.match(page.url(), /#\/settings\?tab=harness$/);
      await button('立即同步').click();
      await page.getByText('AI 接入配置已同步').waitFor();
    }
  }
  assert.ok(calls.some(([cmd, args]) => cmd === 'list_installed_skills' && args.projectRoot === a));
  assert.ok(calls.some(([cmd, args]) => cmd === 'run_project_preflight' && args.projectRoot === a));
  assert.ok(calls.every(([cmd, args]) => cmd !== 'configure_harness' || args.project === ''));
  assert.ok(calls.some(([cmd, args]) => cmd === 'query_sources' && args.projectRoot === a));
  await go('tools/dbhub');
  await button('选择工作区').waitFor();
  await button('切换深浅主题').click();
  cli('rename', '商城', '商城开发');
  await open();
  await page.getByRole('group', { name: '商城开发' }).waitFor();
  await page.keyboard.press('Escape');
  await go('workspaces');
  await page.getByRole('heading', { name: '商城开发' }).waitFor();
  assert.match(page.url(), /#\/settings\?tab=workspaces$/);
  await button('新建工作区').click();
  await page.getByLabel('工作区名称').fill('移动端');
  await button('粘贴路径').click();
  await page.getByLabel('目录路径').fill([a, b, b].join('\n'));
  await button('添加路径').click();
  await page.getByText('已选目录 · 2').waitFor();
  await button('创建工作区').click();
  await page.getByRole('heading', { name: '移动端' }).waitFor();
  assert.deepEqual(cli('list')[1], { name: '移动端', folders: [a, b] });
  await button('移除目录 ' + b).click();
  await button('确认移除').click();
  await page.getByText('已添加目录 · 1').waitFor();
  await button('重命名').click();
  await page.getByLabel('工作区名称').fill('客户端');
  await button('保存名称').click();
  await page.getByRole('heading', { name: '客户端' }).waitFor();
  await page.getByLabel('搜索工作区').fill('backend');
  await page.getByRole('heading', { name: '商城开发' }).waitFor();
  await page.getByLabel('搜索工作区').clear();
  if (process.env.LOOM_SCREENSHOT_DIR) {
    for (const theme of ['dark', 'light']) {
      await page.screenshot({ animations: 'disabled', path: path.join(process.env.LOOM_SCREENSHOT_DIR, 'workspaces-' + theme + '.png') });
      await button('切换深浅主题').click();
    }
  }
  await button('移除目录 ' + b).click();
  await button('确认移除').click();
  await page.getByText('已添加目录 · 1').waitFor();
  assert.deepEqual(cli('list'), [{ name: '商城开发', folders: [a] }, { name: '客户端', folders: [a] }]);
  await go('tools/git-safety');
  await page.getByRole('link', { name: '设置', exact: true }).click();
  await tab('工作区').click();
  for (const name of ['商城开发', '客户端']) {
    await button('移除工作区 ' + name).click();
    await button('确认移除').click();
  }
  await page.getByText('暂无工作区', { exact: true }).waitFor();
  assert.deepEqual(cli('list'), []);
  assert.equal(settings['pluginDirectory.git-safety'], b);
  assert.deepEqual(errors, []);
  assert.deepEqual([a, b, c].map(dir => fs.readdirSync(dir)), before);
});
