import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test, { type TestContext } from 'node:test';
import { setTimeout as wait } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import type { LibrarySource, LibrarySourceOptions } from '@quiai/loom-protocol';
import { createShadowMcpServer } from '../src/mcp/server.js';
import { PluginMarket } from '../src/plugins/market.js';
import { saveLanhuCatalog } from '../src/tools/lanhu-policy.js';
import { globalSourcesFile, manageGlobalSources, sourceGroupsFile } from '../src/tools/global-sources.js';
import {
  createLanhuScheduler, deleteConfiguredSource, handleGlobalSources, listConfiguredSources, listLocalSources, manageDocumentLogin,
  pullConfiguredSource, reportBackConfiguredSource, saveConfiguredSource,
} from '../src/tools/sources-registry.js';
import { globalServiceRoot, ShadowWorkspace } from '../src/workspace/shadow-workspace.js';

function fixture(t: TestContext) {
  const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'loom-links-')));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  t.mock.method(os, 'homedir', () => home);
  const cache = path.join(home, 'cache');
  const service = new ShadowWorkspace(globalServiceRoot(), cache);
  const [a, b, c] = ['A', 'B', 'C'].map(name => {
    const root = path.join(home, name);
    fs.mkdirSync(root);
    return root;
  });
  const project = (root: string) => new ShadowWorkspace(root, cache);
  const members = (...folders: string[]) => fs.writeFileSync(sourceGroupsFile(),
    JSON.stringify([{ id: 'team', name: 'Team', path: a, folders }]));
  members(a, b);
  const save = (entry: LibrarySourceOptions | LibrarySource) =>
    manageGlobalSources(service, { action: 'save', entry }).entries[0];
  const aliases = (projectRoot = '') => manageGlobalSources(service, { action: 'list', projectRoot })
    .entries.map(row => row.source.alias);
  const agents = (root: string) => listConfiguredSources(project(root)).map(item => item.alias);
  return { home, service, project, a, b, c, members, save, aliases, agents };
}

function link(alias: string, options: Partial<LibrarySourceOptions> = {}): LibrarySourceOptions {
  return {
    source: { alias, label: alias, url: 'https://example.test/' + alias, kind: 'api-doc',
      pluginId: 'builtin-document', releaseVersion: 'v1' },
    global: true, projects: [], groups: [], agentProjects: [], agentGroups: [], ...options,
  };
}

test('library scope orders direct, workspace and global links without granting implicit Agent access', async t => {
  const { service, project, a, b, c, save, aliases, agents } = fixture(t);
  save(link('public'));
  save(link('related', { global: false, groups: ['team'] }));
  save(link('specific', { global: false, projects: [b] }));
  assert.deepEqual(aliases(), ['public']);
  assert.deepEqual(aliases(a), ['related', 'public']);
  assert.deepEqual(aliases(b), ['specific', 'related', 'public']);
  assert.deepEqual(aliases(c), ['public']);
  assert.deepEqual(agents(a), []);
  assert.deepEqual(agents(b), []);
  assert.deepEqual(listConfiguredSources(service), []);
  assert.throws(() => manageGlobalSources(project(a), { action: 'list', all: true }), /仅全局服务/);
  await assert.rejects(pullConfiguredSource(project(a), 'https://example.test/public'), /未登记/);
  assert.deepEqual(fs.readdirSync(a), []);
  assert.deepEqual(fs.readdirSync(b), []);
  assert.deepEqual(fs.readdirSync(c), []);
});

test('workspace grant checks the saved members and the current membership on every read', t => {
  const { a, b, c, save, members, aliases, agents } = fixture(t);
  const source = save(link('team-api', {
    global: false, groups: ['team'], agentGroups: [{ id: 'team', projects: [a, b] }],
  }));
  assert.deepEqual(agents(a), ['team-api']);
  assert.deepEqual(agents(b), ['team-api']);
  members(c);
  assert.deepEqual(aliases(b), []);
  assert.deepEqual(aliases(c), ['team-api']);
  assert.deepEqual(agents(b), []);
  assert.deepEqual(agents(c), []);
  assert.throws(() => save({ ...source, source: { ...source.source, label: 'new' } }), /成员/);
  save({ ...source, agentGroups: [{ id: 'team', projects: [a, c] }] });
  assert.deepEqual(agents(c), ['team-api']);
  members();
  assert.deepEqual(agents(c), []);
  assert.throws(() => save(link('invalid', { global: false, groups: ['team'], agentProjects: [c] })), /关联/);
  assert.throws(() => save(link('invalid', { agentGroups: [{ id: 'team', projects: [c] }] })), /成员/);
});

test('an explicit grant is read-only, works for an unregistered directory and revokes without restart', async t => {
  const { project, b, c, save, agents } = fixture(t);
  const base = project(c);
  const entry = save(link('specific', { agentProjects: [c] }));
  assert.deepEqual(agents(b), []);
  const nested = path.join(c, 'child');
  fs.mkdirSync(nested);
  assert.deepEqual(agents(nested), []);
  assert.deepEqual(agents(c), ['specific']);
  const mock = t.mock.method(globalThis, 'fetch', async () => new Response('sample body'));
  const { source, compactText } = await pullConfiguredSource(base, 'specific');
  assert.match(compactText, /sample body/);
  assert.equal(source.libraryId, entry.id);
  assert.match(source.taskId!, /^LIB-/);
  await assert.rejects(reportBackConfiguredSource(base, {
    query: 'specific', recordId: 'R1', status: 'done',
  }), /未授权回填/);
  await assert.rejects(manageDocumentLogin(base, 'specific', 'start'), /读取权限/);
  save({ ...entry, agentProjects: [] });
  await assert.rejects(pullConfiguredSource(base, 'specific'), /未找到匹配/);
  assert.equal(mock.mock.callCount(), 1);
  assert.deepEqual(agents(c), []);
});

test('local aliases take precedence and local edits never copy or delete shared entries', t => {
  const { project, service, a, b, save, agents } = fixture(t);
  const ws = project(a);
  const local = link('local').source;
  saveConfiguredSource(ws, local);
  const file = path.join(ws.paths.rootDir, 'sources.json');
  const before = fs.readFileSync(file, 'utf8');
  const entry = save(link('LOCAL', { agentProjects: [a, b] }));
  save(link('reference', { agentProjects: [a] }));
  assert.equal(fs.readFileSync(file, 'utf8'), before);
  assert.deepEqual(agents(a), ['local', 'reference']);
  assert.deepEqual(agents(b), ['LOCAL']);
  const reference = listConfiguredSources(ws)[1];
  assert.throws(() => saveConfiguredSource(ws, reference), /资料库/);
  assert.throws(() => deleteConfiguredSource(ws, 'reference'), /资料库/);
  assert.deepEqual(saveConfiguredSource(ws, { ...local, label: 'edited' }).map(s => s.alias), ['local']);
  assert.deepEqual(listLocalSources(ws).map(s => s.label), ['edited']);
  assert.doesNotMatch(fs.readFileSync(file, 'utf8'), /reference|libraryId/);
  manageGlobalSources(service, { action: 'remove', id: entry.id, revision: entry.revision, confirmed: true });
  assert.deepEqual(agents(a), ['local', 'reference']);
  assert.deepEqual(agents(b), []);
  assert.deepEqual(deleteConfiguredSource(ws, 'local'), []);
  assert.deepEqual(agents(a), ['reference']);
});

test('conflicts, malformed files and unconfirmed removal leave the library untouched', t => {
  const { save, service } = fixture(t);
  const first = save(link('shared'));
  const changed = save({ ...first, source: { ...first.source, label: 'v2' } });
  assert.equal(changed.revision, 2);
  const file = globalSourcesFile();
  const before = fs.readFileSync(file, 'utf8');
  if (process.platform !== 'win32') assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  assert.throws(() => save(first), /修改或移除/);
  assert.throws(() => save(link('SHARED')), /别名/);
  assert.throws(() => save(link('bad', { global: false })), /可见范围/);
  assert.throws(() => save({ ...first, source: { ...first.source, url: 'file:///private' }, revision: 2 }), /HTTP/);
  assert.throws(() => manageGlobalSources(service, { action: 'remove', id: first.id, revision: 2 }));
  assert.throws(() => manageGlobalSources(service, { action: 'remove', id: first.id, revision: 1, confirmed: true }));
  assert.equal(fs.readFileSync(file, 'utf8'), before);
  fs.writeFileSync(file, '{');
  assert.throws(() => save(link('other')), /读取资料库/);
  assert.equal(fs.readFileSync(file, 'utf8'), '{');
});

test('live MCP description and offline list track grants and removals without an admin tool', async t => {
  const { project, b, save, members } = fixture(t);
  const server = createShadowMcpServer(b, 'codex', path.dirname(project(b).paths.rootDir));
  const [front, back] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: 'source-test', version: '1.0' });
  await server.connect(back);
  await client.connect(front);
  try {
    const description = async () => (await client.listTools()).tools.find(tool => tool.name === 'pull_source')!.description!;
    const list = async () => JSON.stringify((await client.callTool({ name: 'list_sources', arguments: {} })).content);
    const eventually = async (visible: boolean) => {
      for (let n = 0; n < 50; n++) {
        if ((await description()).includes('team-api') === visible) return;
        await wait(100);
      }
      assert.equal((await description()).includes('team-api'), visible);
    };
    assert.ok(!(await client.listTools()).tools.some(tool => tool.name === 'global_sources'));
    const entry = save(link('team-api'));
    assert.doesNotMatch(await list(), /team-api/);
    save({ ...entry, agentGroups: [{ id: 'team', projects: [b] }] });
    assert.match(await list(), /team-api.*只读/);
    await eventually(true);
    members();
    assert.doesNotMatch(await list(), /team-api/);
    await eventually(false);
  } finally {
    await client.close();
    await server.close();
  }
});

const inspect = ({ id, revision }: LibrarySource, op: string) => ({ action: 'inspect', id, revision, op });

test('global previews use the global cache, reject stale or scoped IDs and never grant Agent access', async t => {
  const { home, service, a, project, save, agents } = fixture(t);
  const market = new PluginMarket(service, path.join(home, 'config'));
  const restricted = save(link('private', { global: false, projects: [a] }));
  const document = save(link('doc'));
  const address = 'https://lanhuapp.com/web/#/prototype?docId=shared';
  const prototype = save(link('proto', { source: { ...link('proto').source, kind: 'lanhu',
    pluginId: 'quiteer-plugin-lanhu', url: address } }));
  assert.throws(() => handleGlobalSources(project(a), inspect(document, 'read'), market), /仅全局/);
  assert.throws(() => handleGlobalSources(service, inspect(restricted, 'read'), market), /全局范围/);
  assert.throws(() => handleGlobalSources(service, inspect(document, 'forget'), market), /确认/);
  assert.throws(() => handleGlobalSources(service, inspect(document, 'get'), market), /蓝湖/);
  t.mock.method(globalThis, 'fetch', async () => new Response('Preview'));
  assert.match(JSON.stringify(await handleGlobalSources(service, inspect(document, 'read'), market)), /Preview/);
  save({ ...document, global: false, projects: [a] });
  assert.throws(() => handleGlobalSources(service, inspect(document, 'read'), market), /变更/);
  const scheduler = createLanhuScheduler(service, true, () => market);
  const schedule = { enabled: true, minutes: 30 };
  const configure = { ...inspect(prototype, 'schedule'), schedule };
  assert.throws(() => handleGlobalSources(service, { ...configure, revision: prototype.revision + 1 }, market, scheduler), /变更/);
  await assert.rejects(async () => handleGlobalSources(service, {
    ...configure, schedule: { ...schedule, minutes: 9 },
  }, market, scheduler), /最低 10/);
  await handleGlobalSources(service, configure, market, scheduler);
  const restored = createLanhuScheduler(service, true, () => market);
  const state = await handleGlobalSources(service, inspect(prototype, 'get'), market, restored);
  assert.ok('schedule' in state && state.schedule?.minutes === 30);
  const pageUrl = 'https://lanhuapp.com/home.html';
  saveLanhuCatalog(project(a).paths.rootDir, address, [{ url: pageUrl, title: 'project-only' }]);
  const read = async () => JSON.stringify(await handleGlobalSources(service, inspect(prototype, 'get'), market));
  assert.doesNotMatch(await read(), /project-only/);
  saveLanhuCatalog(service.paths.rootDir, address, [{ url: pageUrl, title: 'global-only' }]);
  assert.match(await read(), /global-only/);
  assert.deepEqual(agents(a), []);
  assert.deepEqual(listConfiguredSources(service), []);
});

test('management CLI uses the global store, validates confirmation and rejects Agent callers', t => {
  const { home, a, agents } = fixture(t);
  const cli = fileURLToPath(new URL('../src/cli/daemon-cli.ts', import.meta.url));
  function run(args: string[], status: number, data?: LibrarySourceOptions) {
    const result = spawnSync(process.execPath, ['--import', 'tsx', cli, 'global-sources', ...args], {
      env: { ...process.env, HOME: home, USERPROFILE: home, QUITEER_HISTORY_CALLER: 'cli', SHADOW_AGENT: '', SHADOW_CALLER: '',
        SHADOW_TOOLCHAIN_CACHE_DIR: path.join(home, 'cache') },
      input: data ? JSON.stringify(data) : '', encoding: 'utf8', windowsHide: true, timeout: 30000,
    });
    assert.equal(result.status, status, result.stderr + result.stdout);
    const response = JSON.parse(result.stdout);
    if (status) assert.equal(response.incomplete, true);
    return response;
  }
  const entry = run(['save', '--stdin'], 0, link('cli', { global: false, projects: [a] })).result.entries[0];
  assert.deepEqual(agents(a), []);
  assert.deepEqual(run(['list', '--project', a], 0).result.entries, [entry]);
  assert.equal(run(['list', '--all', '--agent', 'codex'], 1).code, 'GLOBAL_SOURCES_ERROR');
  run(['remove', entry.id, '--revision', '1'], 1);
  run(['remove', entry.id, '--revision', '1', '--yes'], 0);
  assert.deepEqual(JSON.parse(fs.readFileSync(globalSourcesFile(), 'utf8')), []);
});

test('MasterGo and custom web documents support global and local login without sharing sessions', async t => {
  const { service, home, save, a, project } = fixture(t);
  const market = new PluginMarket(service, path.join(home, 'config'));
  const ws = project(a);
  t.mock.method(globalThis, 'fetch', async () => new Response('fixture document'));
  for (const kind of ['mastergo', 'custom'] as const) {
    const source = { ...link(kind).source, kind, pluginId: kind === 'mastergo' ? 'quiteer-plugin-mastergo' : 'builtin-document' };
    const entry = save(link(kind, { source }));
    saveConfiguredSource(ws, source);
    assert.deepEqual(await handleGlobalSources(service, inspect(entry, 'status'), market), { compactText: '未保存登录' });
    assert.match(JSON.stringify(await handleGlobalSources(service, inspect(entry, 'read'), market)), /fixture document/);
    assert.equal((await manageDocumentLogin(ws, kind, 'status')).compactText, '未保存登录');
    assert.match((await pullConfiguredSource(ws, kind)).compactText, /fixture document/);
    assert.throws(() => handleGlobalSources(service, inspect(entry, 'forget'), market), /确认/);
  }
});
