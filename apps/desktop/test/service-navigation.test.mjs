// Run after building the desktop frontend, with QUITEER_BROWSER_PATH set.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { chromium } from 'playwright-core';
import { preview } from 'vite';

test('exclusive graph engines, independent services, scoped library and live-only monitor', async t => {
  const server = await preview({ root: 'apps/desktop', configFile: false, preview: { host: '127.0.0.1', port: 0 } });
  t.after(() => new Promise(resolve => server.httpServer.close(resolve)));
  const browser = await chromium.launch({ executablePath: process.env.QUITEER_BROWSER_PATH || process.env.CHROMIUM_PATH });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 1280, height: 820 } });
  page.setDefaultTimeout(6000);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  const origin = 'http://127.0.0.1:' + server.httpServer.address().port;
  await page.route('**/*', route => {
    if (new URL(route.request().url()).origin === origin) return route.continue();
    errors.push('Unexpected external request');
    return route.abort();
  });
  await page.addInitScript(() => {
    const directories = {
      'pluginDirectory.quiteer-plugin-feishu-tables': '/tmp/feishu',
      'pluginDirectory.lanhu-design': '/tmp/lanhu',
      'pluginDirectory.builtin-document': '/tmp/docs',
      'pluginDirectory.codegraph': '/tmp/graph',
      'pluginDirectory.git-safety': '/tmp/git',
    };
    const sources = ['lanhu', 'feishu-table', 'api-doc', 'mastergo', 'scenario', 'custom'].map(kind =>
      ({ kind, alias: kind, label: 'local-' + kind, url: 'https://example.invalid/' + kind }));
    const entries = ['feishu.cn', 'lanhuapp.com', 'mastergo.com'].map(id =>
      ({ id, revision: 1, source: { alias: id, label: id, url: 'https://www.' + id, kind: 'custom' } }));
    window.probes = {};
    window.installs = [];
    let revision = 0;
    let calls = [];
    let wake;
    window.activity = next => { calls = next; revision++; wake?.(); };
    const ok = result => JSON.stringify({ ok: true, result });
    window.__TAURI_INTERNALS__ = { transformCallback: () => 1, invoke: async (cmd, args) => {
      if (cmd === 'manage_operation_history') {
        const request=JSON.parse(args.request);
        if(request.action==='source-workspace') return JSON.stringify({root:'/tmp/docs',legacyRoots:[]});
        if(request.action==='workspace-graph') return JSON.stringify({repositories:[],relations:[],issues:[]});
        return JSON.stringify([{name:'测试',folders:['/tmp/graph']}]);
      }
      if (cmd === 'db_get_all_settings') return JSON.stringify({ ...directories, ...JSON.parse(localStorage.getItem('settings') || '{}') });
      if (cmd === 'db_set_setting') {
        const settings = JSON.parse(localStorage.getItem('settings') || '{}');
        localStorage.setItem('settings', JSON.stringify({ ...settings, [args.key]: args.value }));
        return;
      }
      if (cmd === 'query_daemon_health') return ok({ pid: 1, projectHash: 'a' });
      if (cmd === 'configure_harness') return '{"enabled":false,"project":"","agents":[],"errors":[]}';
      if (cmd === 'query_todos') return ok({ todos: [] });
      if (cmd === 'plugin_list') return { ok: true, result: [
        ['quiteer-plugin-feishu-tables', '飞书 CLI'], ['lanhu-design', '蓝湖原型'], ['git-safety', 'Git 安全'],
        ['quiteer-pilot', 'QuiAI Pilot'], ['context7', 'Context7'], ['dbhub', 'DBHub'],
        ['codegraph', 'CodeGraph CLI'], ['graphify', 'Graphify'],
      ].map(([id, name]) => ({
        manifest: { id, name, scope: ['codegraph', 'graphify', 'git-safety'].includes(id) ? 'project' : 'global' },
        circuitOpen: id === 'quiteer-pilot' && !localStorage.recovered,
        enabled: (localStorage.getItem(id) ?? (id === 'graphify' ? 'off' : 'on')) === 'on' })) };
      if (cmd === 'plugin_doctor') window.probes[args.id] = (window.probes[args.id] ?? 0) + 1;
      if (cmd === 'plugin_enable' || cmd === 'plugin_disable') {
        if (cmd === 'plugin_enable' && ['graphify', 'codegraph'].includes(args.id)) {
          if (!args.switchConflicts) return { ok: false, message: 'PLUGIN_CONFLICT' };
          if (window.graphBusy) return { ok: false, message: '图谱正在建图' };
          localStorage.setItem(args.id === 'graphify' ? 'codegraph' : 'graphify', 'off');
        }
        localStorage.setItem(args.id, cmd === 'plugin_enable' ? 'on' : 'off');
        if (cmd === 'plugin_enable' && ['context7', 'dbhub', 'graphify'].includes(args.id)) {
          const key = { context7: 'mcp', dbhub: 'dbhub', graphify: 'python' }[args.id];
          if (args.id !== 'graphify' || !localStorage.graphReady) return { ok: true, result: { doctor: {
            id: args.id, status: 'fail', checks: [{ key, label: key, status: 'fail', detail: '启用时发现缺少 ' + key }],
          } } };
        }
        return { ok: true };
      }
      if (cmd === 'plugin_recover' && args.id === 'quiteer-pilot') {
        localStorage.recovered = 'yes';
        return { ok: false, doctor: { circuitOpen: false, checks: [{ key: 'qpilot-binary', status: 'fail' }] } };
      }
      if (cmd === 'plugin_logs') return { ok: true, result: [{ message: 'test invocation failed', level: 'error' }] };
      if (cmd === 'plugin_doctor' && ['quiteer-pilot', 'context7', 'dbhub'].includes(args.id)) {
        if (args.id === 'context7' && window.contextReady) return { ok: true, result: {
          checks: [{ key: 'mcp', status: 'pass', detail: 'Context7 已可用' }],
        } };
        const key = { 'quiteer-pilot': 'qpilot-binary', context7: 'mcp', dbhub: 'dbhub' }[args.id];
        return { ok: false, doctor: { checks: [{ key, label: key, status: 'fail', detail: '缺少组件 ' + key }] } };
      }
      if (cmd === 'plugin_doctor' && ['graphify', 'codegraph'].includes(args.id)) {
        const keys = args.id === 'graphify' ? ['python', 'graphify'] : ['codegraph', 'git'];
        const checks = keys.map(key => ({ key, label: key,
          status: args.id === 'graphify' && !localStorage.graphReady || key === 'git' && window.noGit ? 'fail' : 'pass' }));
        return checks.some(c => c.status === 'fail')
          ? { ok: false, code: 'PLUGIN_DOCTOR_FAILED', doctor: { checks } } : { ok: true, result: { checks } };
      }
      if (cmd === 'plugin_doctor') return { ok: true, result: { checks: [{ key: 'ok', status: 'pass' }] } };
      if (cmd === 'plugin_resources') {
        if (args.action === 'install') window.installs.push(args.id);
        if (args.action === 'install' && args.id === 'context7') {
          window.contextReady = true;
          return JSON.stringify({ ok: true, items: [] });
        }
        if (args.action === 'install') {
          if (args.id !== 'graphify') throw new Error('unexpected install');
          if (!window.attempted) { window.attempted = true; throw new Error('下载连接中断'); }
          args.progress.onmessage(JSON.stringify({ stage: 'download', percent: 36 }));
          await new Promise(resolve => { window.completeInstall = resolve; });
          localStorage.graphReady = 'yes';
        }
        return JSON.stringify({ ok: true, items: ['graphify', 'context7', 'dbhub'].map(id => ({ id, target: 'darwin-arm64', available: '1' })) });
      }
      if (cmd === 'plugin_data' && args.id === 'graphify') {
        const action = args.input.args[0];
        if (action === 'build') window.graphBuilt = true;
        const result = action === 'god-nodes' ? [{ node: { id: 'init', source_file: 'app.ts' }, degree: 3 }]
          : { nodes: 4, edges: 5, builtAt: window.graphBuilt ? '2026-12-01T01:00:00Z' : null };
        return { ok: true, result: { ok: true, result } };
      }
      if (cmd === 'plugin_data' && args.id === 'codegraph') {
        const [action, symbol] = args.input.args;
        if (action === 'build') return { ok: true, result: { built: true, stale: false, fileCount: 2, nodeCount: 4, edgeCount: 3 } };
        if (action === 'callers') return { ok: true, result: { action, symbol,
          items: [{ name: 'init', kind: 'function', filePath: 'client.ts', startLine: 2, lines: [5, 9], relationships: ['calls'] }] } };
        return { ok: false, incomplete: true, code: 'CODEGRAPH_STALE', message: '源码已变化，请同步' };
      }
      if (cmd === 'query_sources') {
        window.sourceRoot = args.projectRoot;
        return ok({ sources });
      }
      if (cmd === 'global_sources') {
        const request = JSON.parse(args.requestJson);
        if (request.action !== 'list') throw new Error('Unexpected global operation ' + request.action);
        return ok({ entries });
      }
      if (cmd === 'workspace_document_login') return ok({ compactText: '未保存登录' });
      if (cmd === 'pull_workspace_source') return ok({ compactText: args.alias + ' 正文' });
      if (cmd === 'save_workspace_source') {
        window.savedRoot = args.projectRoot;
        window.saved = JSON.parse(args.sourceJson);
        sources.push(window.saved);
        return ok(sources);
      }
      if (cmd === 'query_telemetry' && args.activityOnly) {
        if (args.after === revision) await new Promise(resolve => { wake = resolve; });
        if (!calls) throw new Error('disconnected');
        return ok({ revision, activeCalls: calls });
      }
      if (cmd === 'query_telemetry') return ok({ recentEvents: [
        { id: '1', timestamp: new Date().toISOString(), caller: 'codex', tool: 'create_snapshot', pluginId: 'git-safety',
          files: ['feishu.ts'], status: 'ok' },
        { id: '2', timestamp: new Date().toISOString(), caller: 'codex', tool: 'list_sources', note: '0 sources' },
        { id: '3', timestamp: new Date().toISOString(), caller: 'codex', tool: 'plugin_gate',
          gate: { phase: 'session_start', pluginIds: ['one', 'two', 'three', 'four', 'five', 'git-safety'] } },
        { id: '4', timestamp: new Date().toISOString(), caller: 'codex', tool: 'pull_source', note: 'feishu-alias' },
        { id: '5', timestamp: new Date().toISOString(), caller: 'codex', tool: 'plugin_gate',
          note: 'session: 6 gates (one, two, three, four +2)' },
        { id: '6', timestamp: new Date().toISOString(), caller: 'codex', tool: 'list_todos', note: '0 pending' },
        { id: '7', timestamp: new Date().toISOString(), caller: 'mcp', tool: 'tools/list', pluginId: 'graphify', status: 'ok' },
      ] });
      if (cmd === 'get_feishu_session_status') return '{"loggedIn":false}';
      return ok({});
    }};
  });
  const base = origin + '/#';
  await page.goto(base + '/library?tab=lanhu');
  const nav = page.getByRole('navigation');
  const link = name => nav.getByRole('link', { name, exact: true });
  const button = name => page.getByRole('button', { name, exact: true });
  await page.waitForURL(base + '/lanhu');
  const list = page.locator('#library-pages');
  assert.deepEqual(await list.getByRole('link').allTextContents(), ['接口文档', 'MasterGo', '其他']);
  await button('资料').click();
  await list.waitFor({ state: 'hidden' });
  await link('飞书').click();
  async function pick() {
    await button('选择工作区').click();
    await page.getByRole('menuitem',{name:'测试'}).click();
  }
  async function advanced() {
    await pick();
    await page.getByText('高级工具 · 图谱引擎和索引').click();
  }
  const sourcePicker = name => page.getByRole('combobox', { name: '选择' + name + '资料源', exact: true });
  await pick();
  await sourcePicker('飞书').getByText('local-feishu-table', { exact: true }).waitFor();
  await button('取消固定飞书').click();
  await link('飞书').waitFor({ state: 'detached' });
  await page.reload();
  await pick();
  await sourcePicker('飞书').getByText('local-feishu-table', { exact: true }).waitFor();
  assert.equal(await link('飞书').count(), 0);
  await link('蓝湖').click();
  await link('插件').click();
  await button('将飞书固定到侧栏').click();
  await link('飞书').waitFor();
  await list.waitFor();
  for (const [name, root, kinds] of [
    ['蓝湖', '/tmp/docs', ['local-lanhu']],
    ['飞书', '/tmp/docs', ['local-feishu-table']],
    ['接口文档', '/tmp/docs', ['local-api-doc']],
    ['其他', '/tmp/docs', ['local-scenario', 'local-custom']],
    ['MasterGo', '/tmp/docs', ['local-mastergo']],
  ]) {
    await link(name).click();
    await pick();
    const combo = sourcePicker(name);
    await combo.getByText(kinds[0], { exact: true }).waitFor();
    assert.equal(await page.evaluate(() => window.sourceRoot), root);
    await combo.click();
    const options = page.getByRole('listbox').getByRole('option');
    await options.first().waitFor();
    assert.deepEqual(await options.allTextContents(), kinds);
    await page.keyboard.press('Escape');
  }
  await button('添加').click();
  await page.getByPlaceholder('粘贴MasterGo链接…').fill('https://example.feishu.cn/docx/test');
  await button('保存').click();
  await page.getByText('链接与当前分类不符，请在对应页面添加。').waitFor();
  assert.equal(await page.evaluate(() => window.saved), undefined);
  await page.getByPlaceholder('粘贴MasterGo链接…').fill('https://mastergo.com/file/1');
  await button('保存').click();
  await page.waitForFunction(() => window.saved);
  const saved = await page.evaluate(() => window.saved);
  assert.equal(await page.evaluate(() => window.savedRoot), '/tmp/docs');
  assert.equal(saved.url, 'https://mastergo.com/file/1');
  assert.equal(saved.kind, 'mastergo');
  assert.match(saved.alias, /^src-[a-z0-9]+$/);
  await sourcePicker('MasterGo').getByText(saved.alias, { exact: true }).waitFor();
  assert.equal(saved.pluginId, 'quiteer-plugin-mastergo');
  assert.equal(saved.releaseVersion, 'unassigned');
  await link('插件').click();
  const marketCard = id => page.locator('a[href="#/tools/' + id + '"]');
  await marketCard('quiteer-pilot').getByText('已熔断').click();
  await page.getByText('缺少组件 qpilot-binary').waitFor();
  assert.equal(await button('重启').count(), 0);
  await button('运行日志').click();
  await page.getByText('test invocation failed').waitFor();
  await button('解除熔断并自检').click();
  await button('一键安装 qpilot').waitFor();
  await page.getByText('已解除熔断，自检仍有未通过的项目。').waitFor();
  for (const id of ['dbhub', 'context7']) {
    await link('插件').click();
    await marketCard(id).click();
    await button('一键安装运行环境').waitFor();
    await button('插件配置').waitFor();
  }
  // Enabling must show a fresh report, even from the logs tab, without downloading anything.
  await button('停用').click();
  await button('启用').waitFor();
  await button('运行日志').click();
  await page.getByText('test invocation failed').waitFor();
  const probes = await page.evaluate(() => window.probes.context7);
  await button('启用').click();
  await page.getByText('启用时发现缺少 mcp').waitFor();
  await page.getByText('已启用 · 未就绪').waitFor();
  assert.equal(await page.evaluate(() => window.probes.context7), probes);
  assert.deepEqual(await page.evaluate(() => window.installs), []);
  await button('一键安装运行环境').click();
  await page.getByText('Context7 已可用').waitFor();
  assert.equal(await page.evaluate(() => window.probes.context7), probes + 1);
  assert.equal(await button('一键安装运行环境').count(), 0);
  await link('插件').click();
  const graphCard = page.getByRole('link', { name: /代码图谱/ });
  const search = page.getByPlaceholder('搜索插件名称或 ID…');
  for (const term of ['graphify', 'CodeGraph']) {
    await search.fill(term);
    await graphCard.waitFor();
    assert.equal(await graphCard.count(), 1);
  }
  await search.fill('');
  assert.equal(await marketCard('graphify').count(), 0);
  await graphCard.click();
  await advanced();
  const engine = name => page.getByRole('radio', { name, exact: true });
  const selected = name => page.getByRole('radio', { name, exact: true, checked: true }).waitFor();
  await selected('CodeGraph CLI');
  await page.getByText('理解架构与模块关系').waitFor();
  await button('全量建图').click();
  await page.getByText('索引已就绪 · 2 个文件 · 4 个节点 · 3 条关系').waitFor();
  await page.getByLabel('代码符号').fill('load');
  await button('上游调用').click();
  await page.getByText('上游调用 · load · 1 条').waitFor();
  await page.getByText('client.ts:2 · 引用行 5, 9').waitFor();
  await button('两层影响范围').click();
  await page.getByText('源码已变化，请同步').waitFor();
  assert.equal(await page.getByText(/client.ts:2/).count(), 0);
  await page.evaluate(() => { window.graphBusy = true; });
  await engine('Graphify').click();
  await page.getByText('图谱正在建图').waitFor();
  await selected('CodeGraph CLI');
  await page.evaluate(() => { window.graphBusy = false; });
  await engine('Graphify').click();
  await selected('Graphify');
  await page.getByText('启用时发现缺少 python').waitFor();
  assert.equal(await page.evaluate(() => window.probes.graphify ?? 0), 0);
  await button('一键安装运行环境').waitFor();
  assert.equal(await button('重启').count(), 0);
  assert.equal(await button('构建 / 更新图谱').count(), 0);
  await button('一键安装运行环境').click();
  await page.getByText('下载连接中断').waitFor();
  await button('重试安装').click();
  await page.getByText('正在下载运行组件 · 36%').waitFor();
  await page.evaluate(() => window.completeInstall());
  await page.getByText('运行环境已就绪').waitFor();
  await button('查看关键节点').click();
  await page.getByText('当前工作区还没有图谱，请先构建图谱。').waitFor();
  await button('构建 / 更新图谱').click();
  await page.getByText(/4 个节点 · 5 条关系/).waitFor();
  await button('查看关键节点').click();
  await page.getByText('3 条连接').waitFor();
  assert.equal(await button('全量建图').count(), 0);
  await page.goto(base + '/tools/graphify');
  await page.reload();
  await advanced();
  await selected('Graphify');
  await page.evaluate(() => { window.noGit = true; });
  await engine('CodeGraph CLI').click();
  await page.getByText('git', { exact: true }).waitFor();
  assert.equal(await button('一键安装运行环境').count(), 0);
  assert.equal(await button('全量建图').count(), 0);
  await page.evaluate(() => { window.noGit = false; });
  await button('Doctor 自检').click();
  await button('全量建图').waitFor();
  await engine('关闭图谱').click();
  await selected('关闭图谱');
  assert.equal(await button('全量建图').count(), 0);
  await link('插件').click();
  await graphCard.getByText('已停用').waitFor();
  await button('全部插件').click();
  assert.equal(await graphCard.count(), 0);
  await page.evaluate(() => {
    localStorage.setItem('graphify', 'on');
    localStorage.setItem('codegraph', 'on');
  });
  await page.reload();
  await graphCard.getByText('待选择').click();
  await advanced();
  await page.getByText(/旧配置同时启用了两个引擎/).waitFor();
  await engine('Graphify').click();
  await selected('Graphify');
  await link('插件').click();
  for (const [id, name] of [['quiteer-plugin-feishu-tables', '飞书'], ['lanhu-design', '蓝湖']]) {
    await marketCard(id).click();
    await button('停用').click();
    await button('启用').waitFor();
    await link(name).waitFor({ state: 'detached' });
    await link('插件').click();
    await marketCard(id).getByText('已停用').waitFor();
    assert.equal(await page.getByText('打开' + name, { exact: true }).count(), 0);
  }
  await page.evaluate(() => { window.contextReady = false; });
  await button('角色向导').click();
  await page.getByRole('button', { name: /后端 \/ 全栈/ }).click();
  await button('一键启用所选方案').click();
  const setup = page.getByRole('dialog');
  await setup.getByText('启用时发现缺少 mcp').waitFor();
  await setup.getByText('启用时发现缺少 dbhub').waitFor();
  await setup.getByText('插件未注册').first().waitFor();
  await setup.getByRole('button', { name: '一键安装运行环境' }).last().click();
  await setup.getByText('启用时发现缺少 mcp').waitFor({ state: 'detached' });
  assert.equal(await setup.getByRole('button', { name: '一键安装运行环境' }).count(), 1);
  await button('完成').click();
  await page.keyboard.press('Control+k');
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('textbox').fill('飞书');
  assert.equal(await dialog.getByText(/飞书/).count(), 0);
  await page.keyboard.press('Escape');
  await page.goto(base + '/library?tab=lanhu');
  await page.waitForURL(base + '/tools');
  await page.goto(base + '/feishu');
  await page.waitForURL(base + '/tools');
  await marketCard('quiteer-plugin-feishu-tables').click();
  await button('启用').click();
  await link('飞书').waitFor();
  assert.equal(await link('蓝湖').count(), 0);
  await link('监控').click();
  const table = page.getByRole('table').filter({ hasText: '执行动作' });
  const row = text => table.getByRole('row').filter({ hasText: text });
  await row('feishu.ts').getByText('git-safety', { exact: true }).waitFor();
  assert.match(await row('feishu.ts').innerText(), /创建 Git 安全快照/);
  assert.match(await row('列出 MCP 工具').innerText(), /MCP（客户端未知）/);
  assert.match(await row('0 个数据源').innerText(), /Loom 内置/);
  assert.match(await row('0 条未完成').innerText(), /读取全局待办/);
  assert.match(await row('five').innerText(), /声明 6 项.*Git 安全/);
  assert.match(await row('旧记录缺少 2 项').innerText(), /four/);
  assert.match(await row('feishu-alias').innerText(), /归属未记录/);
  assert.doesNotMatch(await page.locator('main').innerText(), /省 Token|TOK\b|累计节省上下文/);
  const flow = page.locator('.loom-conduit-flow');
  await page.getByText('空闲', { exact: true }).waitFor();
  assert.equal(await flow.count(), 0);
  await page.evaluate(() => window.activity([{ caller: 'cursor', pluginId: 'lanhu-design', toolName: 'pull_source' }]));
  await page.getByText('1 个调用中').waitFor();
  assert.equal(await flow.count(), 2);
  assert.equal(await page.locator('animateMotion').count(), 2);
  await page.evaluate(() => window.activity([]));
  await page.getByText('空闲', { exact: true }).waitFor();
  assert.equal(await flow.count(), 0);
  assert.equal(await page.locator('animateMotion').count(), 0);
  assert.equal(await page.locator('path[style*="running"]').count(), 0);
  await page.evaluate(() => window.activity([{ caller: 'codex', pluginId: 'git-safety', toolName: 'create_snapshot' }]));
  await page.getByText('1 个调用中').waitFor();
  await page.evaluate(() => window.activity(null));
  await page.getByText('实时状态不可用').waitFor();
  assert.equal(await flow.count(), 0);
  assert.deepEqual(errors, []);
});
