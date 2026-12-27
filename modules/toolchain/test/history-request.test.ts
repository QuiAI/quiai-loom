import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { FEISHU_PLUGIN_ID, PluginMarket } from '../src/plugins/market.js';
import { ShadowWorkspace } from '../src/workspace/shadow-workspace.js';
import { cliWorkspaces, historyRequest, runHistoryCli } from '../src/cli/history.js';
import { listHistory, projectContext, traceOperation } from '../runtime/operation-history.mjs';

test('plugin directory shortcuts share saved paths across plugins without changing assignments or legacy sources', async t => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'loom-shortcuts-'));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  t.mock.method(os, 'homedir', () => home);
  const config = path.join(home, '.config', 'quiteer-loom');
  const a = path.join(home, '项目 甲 🦦');
  const b = path.join(home, '项目 乙');
  const c = path.join(home, '旧目录');
  const missing = path.join(home, 'missing');
  for (const dir of [config, a, b, c]) fs.mkdirSync(dir, { recursive: true });
  const file = path.join(config, 'preferences.json');
  const registry = path.join(config, 'workspaces.json');
  const original = JSON.stringify([{ path: missing, folders: [c, a, missing, file], sources: [{ alias: 'kept' }] }]);
  fs.writeFileSync(registry, original);
  fs.writeFileSync(file, JSON.stringify({ 'pluginDirectory.codegraph': a, recentPluginDirectories: 'invalid' }));
  const read = () => historyRequest({ action: 'recent-directories' });
  const save = (id: string, value: string) => historyRequest({ action: 'preferences-set', key: 'pluginDirectory.' + id, value });
  assert.deepEqual(await read(), [a, c]);
  await save('codegraph', b);
  assert.deepEqual(await read(), [b, a, c]);
  await save('git-safety', a);
  await save('git-safety', '');
  assert.deepEqual(await read(), [a, b, c]);
  assert.equal(JSON.parse(fs.readFileSync(file, 'utf8'))['pluginDirectory.codegraph'], b);
  await save('ai-harness', b + path.sep);
  const repeated = await read();
  assert.equal(repeated.length, 3);
  assert.equal(path.resolve(repeated[0]), b);
  fs.rmdirSync(b);
  assert.deepEqual(await read(), [a, c]);
  assert.equal(fs.readFileSync(registry, 'utf8'), original);
  assert.deepEqual(fs.readdirSync(a), []);
  assert.deepEqual(fs.readdirSync(c), []);
  fs.writeFileSync(registry, '{');
  assert.deepEqual(await read(), [a]);
  const paths = Array.from({ length: 14 }, (_, i) => path.join(home, String(i)));
  for (const dir of paths) {
    fs.mkdirSync(dir);
    await save('codegraph', dir);
  }
  assert.deepEqual(await read(), paths.slice(-12).reverse());
});

test('the desktop and CLI history handler restores a Feishu record once and exports only the filtered metadata', async t => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'loom-history-api-'));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  t.mock.method(os, 'homedir', () => home);
  const exists = fs.existsSync;
  t.mock.method(fs, 'existsSync', (file: string) =>
    !/^lark-cli(?:\.cmd|\.exe)?$/i.test(path.basename(String(file))) && exists(file));
  const secrets = path.join(home, '.config', 'quiteer-loom', 'secrets');
  fs.mkdirSync(secrets, { recursive: true });
  fs.writeFileSync(path.join(secrets, 'feishu-session.json'), JSON.stringify({ accessToken: 'fixture-token' }));

  let rows = [{ record_id: 'first', fields: { Title: 'private cell' } }];
  let created = 0;
  let expectedToken = 'fixture-token';
  t.mock.method(globalThis, 'fetch', async (url: URL, options: RequestInit) => {
    assert.equal(url.origin, 'https://open.feishu.cn');
    assert.equal(new Headers(options.headers).get('authorization'), 'Bearer ' + expectedToken);
    const api = url.pathname;
    let data: unknown;
    if (api.endsWith('/fields')) data = { items: [{ field_name: 'Title', type: 1 }] };
    else if (options.method === 'GET' && api.endsWith('/records')) data = { items: rows };
    else if (options.method === 'DELETE' && api.endsWith('/records/first')) {
      rows = []; data = {};
    } else if (options.method === 'POST' && api.endsWith('/records')) {
      const record = { record_id: 'new-' + ++created, fields: JSON.parse(String(options.body)).fields };
      rows.push(record); data = { record };
    } else throw new Error('unexpected fixture API ' + api);
    return Response.json({ code: 0, data });
  });
  const { writeTrackedRecord } = await import('../../plugins/feishu-tables/src/record-history.mjs');
  const project = path.join(home, 'project');
  fs.mkdirSync(project);
  const ctx = projectContext(project);
  const market = new PluginMarket(new ShadowWorkspace(project));
  const configured = await market.command({ command: 'plugin_config_set', id: FEISHU_PLUGIN_ID,
    key: 'FEISHU_USER_TOKEN', value: 'scoped-fixture-token' });
  assert.equal(configured.ok, true);
  await writeTrackedRecord(ctx, 'https://test.feishu.cn/base/appA?table=tblA', 'delete', { id: 'first', confirm: true });
  assert.equal(rows.length, 0);
  expectedToken = 'scoped-fixture-token';
  const id = listHistory(ctx)[0].id;
  const preview = await historyRequest({ action: 'preview', id });
  assert.match(preview.description, /新记录/);
  assert.equal(preview.project, ctx.project);
  for (const action of ['preview', 'restore']) {
    await assert.rejects(historyRequest({ action, id, project: path.join(home, 'other'), token: preview.token, confirmed: true }), /不属于指定项目/);
  }
  assert.equal(created, 0);
  await assert.rejects(historyRequest({ action: 'restore', id }), /确认/);
  await historyRequest({ action: 'restore', id, token: preview.token, confirmed: true });
  assert.deepEqual(rows, [{ record_id: 'new-1', fields: { Title: 'private cell' } }]);
  await assert.rejects(historyRequest({ action: 'restore', id, confirmed: true }), /已恢复/);
  assert.equal(created, 1);
  assert.ok(listHistory(ctx).some(row => row.parent === id && row.project === ctx.project));
  const exported = await historyRequest({ action: 'export-file', search: '飞书', project });
  const data = fs.readFileSync(exported.path, 'utf8');
  assert.equal(JSON.parse(data).length, 2);
  assert.doesNotMatch(data, /private cell|fixture-token|导出操作记录/);
  await historyRequest({ action: 'remove', id, confirmed: true });
  assert.equal(rows[0].fields.Title, 'private cell');
});

test('a first CLI edit migrates SQLite-only workspaces and an intentionally empty registry stays empty', async t => {
  const { DatabaseSync } = await import('node:sqlite');
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'loom-registry-'));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  t.mock.method(os, 'homedir', () => home);
  t.mock.method(console, 'log', () => {});
  const config = path.join(home, '.config', 'quiteer-loom');
  const project = path.join(home, 'repository');
  fs.mkdirSync(project);
  fs.mkdirSync(config, { recursive: true });
  const db = new DatabaseSync(path.join(config, 'quiteer.db'));
  db.exec('CREATE TABLE workspaces (id TEXT, name TEXT, primary_path TEXT, folders_json TEXT, sources_json TEXT, sort_order INTEGER)');
  db.prepare('INSERT INTO workspaces VALUES (?,?,?,?,?,0)').run('legacy', '旧名称', project, JSON.stringify([project]), '[]');
  db.close();
  await assert.rejects(cliWorkspaces(['add', path.join(home, 'missing')]), /目录无效/);
  await assert.rejects(cliWorkspaces(['add', path.join(config, 'quiteer.db')]), /目录无效/);
  await assert.rejects(cliWorkspaces(['remove', 'missing', '--yes']), /不存在/);
  assert.equal(fs.existsSync(path.join(config, 'workspaces.json')), false);
  await cliWorkspaces(['rename', 'legacy', '新名称']);
  assert.equal((await historyRequest({ action: 'registry-read' }))[0].name, '新名称');
  await assert.rejects(cliWorkspaces(['remove', 'legacy']), /--yes/);
  await cliWorkspaces(['remove', 'legacy', '--yes']);
  await cliWorkspaces(['list']);
  assert.deepEqual(await historyRequest({ action: 'registry-read' }), []);
});

test('history supports English action searches and exports to an explicit outside path', async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'loom-history-export-'));
  t.after(() => fs.rmSync(root, {recursive:true,force:true}));
  t.mock.method(os, 'homedir', () => root);
  const project = path.join(root, 'project');
  fs.mkdirSync(project);
  await traceOperation(projectContext(project), '创建 Git 快照', 'v1', () => true);
  const request = {action:'export-file', project, search:'snapshot', destination:path.join(root, 'reports', 'history.json')};
  const result = await historyRequest(request);
  assert.equal(result.path, request.destination);
  assert.equal(JSON.parse(fs.readFileSync(result.path,'utf8'))[0].action,'创建 Git 快照');
  await assert.rejects(historyRequest(request), /EEXIST/);
  await assert.rejects(historyRequest({...request,destination:path.join(project,'export.json')}), /宿主项目/);
  assert.deepEqual(fs.readdirSync(project),[]);
});

test('an explicitly invalid project scope cannot start an export', async () => {
  for (const flags of [['--project'], ['--project', ' '], ['--project='], ['--project', '--json']]) {
    await assert.rejects(runHistoryCli(['export-file', ...flags]), /--project/);
  }
});

test('a truncated history record preserves healthy filtered results and marks exported coverage', async t => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'loom-partial-history-'));
  t.after(() => fs.rmSync(home, {recursive:true, force:true}));
  t.mock.method(os, 'homedir', () => home);
  const project = path.join(home, 'A');
  fs.mkdirSync(project);
  const ctx = projectContext(project);
  await traceOperation(ctx, '测试', 'A', () => true);
  const broken = path.join(home, '.config', 'quiteer-loom', 'operation-history', 'broken.json');
  fs.writeFileSync(broken, '{');
  for (const action of ['list', 'export', 'export-file']) {
    const reply = await historyRequest({ action, project });
    const data = action === 'export-file' ? JSON.parse(fs.readFileSync(reply.path, 'utf8')) : reply;
    assert.equal(data.incomplete, true);
    assert.deepEqual(data.unreadable, ['broken.json']);
    assert.deepEqual(data.items.map((row: {target:string}) => row.target), ['A']);
  }
  assert.equal(fs.readFileSync(broken, 'utf8'), '{');
});

test('listing legacy workspace links checks every source file before any migration', async t => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'loom-migrate-links-'));
  t.after(() => fs.rmSync(home, {recursive:true, force:true}));
  t.mock.method(os, 'homedir', () => home);
  const registry = path.join(home, '.config', 'quiteer-loom', 'workspaces.json');
  fs.mkdirSync(path.dirname(registry), {recursive:true});
  const entries = ['a', 'b'].map(id => ({id, name:id, path:path.join(home,id), sources:[{alias:id}]}));
  fs.writeFileSync(registry, JSON.stringify(entries));
  const [first, second] = entries.map(ws => path.join(new ShadowWorkspace(ws.path).paths.rootDir, 'sources.json'));
  fs.mkdirSync(path.dirname(second), {recursive:true});
  fs.writeFileSync(second, '{');
  await assert.rejects(cliWorkspaces(['list']), /读取/);
  assert.equal(fs.existsSync(first), false);
  assert.equal(fs.readFileSync(second, 'utf8'), '{');
  fs.writeFileSync(second, '[]');
  await cliWorkspaces(['list']);
  assert.deepEqual(JSON.parse(fs.readFileSync(first, 'utf8')), entries[0].sources);
});

test('workspace folder shortcuts are independent of legacy grants, plugin settings and host files', async t => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'loom-folders-'));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  t.mock.method(os, 'homedir', () => home);
  const config = path.join(home, '.config', 'quiteer-loom');
  const [a, b, c] = ['前端 项目', '后端', '共享'].map(name => path.join(home, name));
  for (const dir of [config, a, b, c]) fs.mkdirSync(dir, { recursive: true });
  const registry = path.join(config, 'workspaces.json');
  const old = JSON.stringify([{ id: 'ws', name: '原项目', path: a, folders: [a, b], sources: [{ alias: 'private' }] }]);
  fs.writeFileSync(registry, old);
  const prefs = path.join(config, 'preferences.json');
  const settings = { 'pluginDirectory.git-safety': a, recentPluginDirectories: JSON.stringify([b]) };
  fs.writeFileSync(prefs, JSON.stringify(settings));
  const read = () => historyRequest({ action: 'directory-workspaces' });
  const expected = [{ name: '原项目', folders: [a, b] }];
  assert.deepEqual(await read(), expected);
  assert.deepEqual(JSON.parse(fs.readFileSync(prefs, 'utf8')), settings);
  let response = '';
  t.mock.method(console, 'log', (line: string) => { response = line; });
  const cli = async (...args: string[]) => {
    await cliWorkspaces(['folders', ...args, '--json']);
    const reply = JSON.parse(response);
    assert.equal(reply.ok, true, response);
    return reply.result;
  };
  const updated = await cli('create', '客户端', b, c, b + path.sep);
  assert.deepEqual(updated, [...expected, { name: '客户端', folders: [b, c] }]);
  assert.deepEqual(await read(), updated);
  await assert.rejects(historyRequest({ action: 'directory-workspaces', expected,
    edit: { op: 'delete', name: '原项目', confirmed: true } }), /已变化/);
  await assert.rejects(historyRequest({ action: 'directory-workspaces',
    edit: { op: 'add', name: '原项目', folders: [c, prefs] } }), /不可用/);
  await assert.rejects(historyRequest({ action: 'directory-workspaces',
    edit: { op: 'delete', name: '原项目', confirmed: false } }), /确认/);
  assert.deepEqual(await read(), updated);
  const resolve = async (name:string, folders:string[]) =>
    await historyRequest({ action:'source-workspace', workspace:{name,folders} }) as {root:string;legacyRoots:string[]};
  const monitored = async () => await historyRequest({action: 'monitored-workspaces'}) as {service?: string}[];
  assert.ok((await monitored()).every(g => !g.service));
  const space = await resolve('原项目',[a,b]);
  assert.equal((await monitored())[0].service,space.root);
  assert.equal((await monitored())[1].service,undefined);
  assert.ok(space.root.startsWith(path.join(config,'source-workspaces')+path.sep));
  assert.notEqual(space.root,(await resolve('客户端',[b,c])).root);
  await cliWorkspaces(['source-root','原项目','--json']);
  assert.equal(JSON.parse(response).result.root,space.root);
  for (const project of [a,b,c,space.root]) {
    await traceOperation(projectContext(project),'测试分组','scope',()=>true);
  }
  const scoped = await historyRequest({action:'list',workspace:expected[0]}) as {items:{project:string}[]};
  assert.deepEqual(scoped.items.map(item=>item.project).sort(),[a,b,space.root].sort());
  await cli('add', '原项目', c);
  await assert.rejects(resolve('原项目',[a,b]),/已变化/);
  await cli('rename', '原项目', '服务端');
  assert.equal((await resolve('服务端',[a,b,c])).root,space.root);
  fs.rmdirSync(b);
  await cli('remove', '客户端', b, '--yes');
  await assert.rejects(historyRequest({ action: 'directory-workspaces',
    edit: { op: 'remove', name: '客户端', folder: c, confirmed: true } }), /保留/);
  await historyRequest({ action: 'directory-workspaces', edit: { op: 'delete', name: '服务端', confirmed: true } });
  assert.deepEqual(await cli('list'), [{ name: '客户端', folders: [c] }]);
  await cli('create','原项目',a);
  assert.notEqual((await resolve('原项目',[a])).root,space.root);
  await cli('delete','原项目','--yes');
  await cli('delete', '客户端', '--yes');
  assert.deepEqual(await read(), []);
  const { directoryWorkspaces, ...rest } = JSON.parse(fs.readFileSync(prefs, 'utf8'));
  assert.equal(directoryWorkspaces, '[]');
  assert.deepEqual(rest, settings);
  assert.equal(fs.readFileSync(registry, 'utf8'), old);
  for (const dir of [a, c]) assert.deepEqual(fs.readdirSync(dir), []);
});
