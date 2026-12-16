import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test, type TestContext } from 'node:test';
import { PluginMarket } from '../src/plugins/market.js';
import { ShadowWorkspace } from '../src/workspace/shadow-workspace.js';

function fixture(t: TestContext, id: string) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'loom-data-'));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
  const root = path.join(tmp, 'host');
  fs.mkdirSync(root);
  const market = new PluginMarket(new ShadowWorkspace(root, path.join(tmp, 'cache')), path.join(tmp, 'config'));
  market.runtime.enable(id, true);
  return { root, market, call: (input: object) => market.desktopData(id, input) };
}

test('database connections test before activation, keep secrets private and only preview base tables', async t => {
  const { root, market, call } = fixture(t, 'dbhub');
  const { DatabaseSync } = await import('node:sqlite');
  const file = path.join(root, 'data.sqlite');
  const db = new DatabaseSync(file);
  db.exec('CREATE TABLE "中文 表" (id INTEGER PRIMARY KEY, value TEXT NOT NULL); CREATE VIEW hidden AS SELECT 1;');
  for (let i = 0; i < 24; i++) db.prepare('INSERT INTO "中文 表" VALUES (?, ?)').run(i, 'test');
  db.close();
  const before = fs.readFileSync(file);
  const dsn = 'sqlite:///' + file.replaceAll('\\', '/');
  const save = { action: 'save', name: 'one', schema: 'main', dsn, timeout: 5000 };
  const probe = { action: 'test', dsn, timeout: 5000 };
  assert.deepEqual((await call(probe)).result, { tables: [{ schema: 'main', table: '中文 表' }] });
  assert.deepEqual((await call({ action: 'settings' })).result, { profiles: [] });
  const result = await call(save);
  assert.deepEqual((await call({ ...probe, dsn: '' })).result, result.result);
  const failed = await call({ ...probe, dsn: dsn + 'missing' });
  assert.equal(failed.ok, false);
  assert.ok(!JSON.stringify(failed).includes(file));
  assert.deepEqual(result.result, { tables: [{ schema: 'main', table: '中文 表' }] });
  assert.equal((await call({ ...save, dsn: dsn + 'missing' })).ok, false);
  const preview = { action: 'preview', schema: 'main', table: '中文 表', name: 'one' };
  const data = (await call(preview)).result as { columns: object[]; rows: string[][] };
  assert.equal(data.rows.length, 20);
  assert.deepEqual(data.rows[0], ['0','test']);
  assert.deepEqual(data.columns[0], { name: 'id', type: 'INTEGER', primary: true, nullable: false });
  for (const table of ['hidden', 'missing', 'sqlite_schema']) assert.equal((await call({ ...preview, table })).ok, false);
  await call({ ...save, name: 'two' });
  assert.equal((await call(preview)).ok, false);
  assert.ok((await call({ action: 'switch', name: 'one' })).ok);
  const settings = await call({ action: 'settings' });
  assert.deepEqual(settings.result, { profiles: ['one','two'].map(name => ({ name, schema: 'main', timeout: 5000 })) });
  assert.ok(!JSON.stringify(market.runtime.configGet('dbhub')).includes(file));
  assert.deepEqual(fs.readFileSync(file), before);
  assert.deepEqual(fs.readdirSync(root), ['data.sqlite']);
  market.runtime.enable('dbhub', false);
  assert.equal((await call(preview)).ok, false);
});

test('desktop Sentry filters unresolved issues and returns stack summaries without changing public output', async t => {
  const id = 'sentry-observability';
  const { root, market, call } = fixture(t, id);
  const issue = { id: '21', project: { slug: 'ui' }, level: 'error', title: 'Parse error', status: 'unresolved',
    count: '5', lastSeen: '2026-12-10', permalink: 'https://example.org/issues/21' };
  const urls: URL[] = [];
  const server = createServer((req, res) => {
    assert.equal(req.method, 'GET');
    if (req.headers.authorization !== 'Bearer fixture-token') return res.writeHead(401).end('{}');
    const url = new URL(req.url!, 'http://localhost');
    urls.push(url);
    if (url.searchParams.has('statsPeriod') && !['24h', '14d'].includes(url.searchParams.get('statsPeriod')!))
      return res.writeHead(400).end('{"detail":"Invalid stats_period"}');
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify(url.pathname.endsWith('/issues/') ? [issue] : url.pathname.endsWith('/latest/') ?
      { tags: [{ key: 'environment', value: 'prod' }], entries: [{ type: 'exception', data: { values: [
        { type: 'Error', value: 'Parse', stacktrace: { frames: [{ filename: 'main.ts', lineNo: 2 }] } },
      ] } }] } : issue));
  }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  const draft = { action: 'save', baseUrl: 'http://127.0.0.1:' + address.port, projectSlug: 'ui', orgSlug: 'org',
    authToken: 'fixture-token', environment: 'prod' };
  assert.ok((await call(draft)).ok);
  const denied = await call({ ...draft, authToken: 'wrong' });
  assert.equal(denied.ok, false);
  assert.equal(denied.code, 'PLUGIN_AUTH_REQUIRED');
  assert.equal(denied.incomplete, true);
  assert.ok(!JSON.stringify(await call({ action: 'settings' })).includes('fixture-token'));
  const data = await call({ action: 'list', environment: 'stage', period: '24h' });
  assert.match(JSON.stringify(data.result), /"level":"error"/);
  assert.equal(urls.at(-1)?.searchParams.get('environment'), 'stage');
  assert.equal(urls.at(-1)?.searchParams.has('statsPeriod'), false);
  assert.equal(urls.at(-1)?.searchParams.get('query'), 'is:unresolved lastSeen:-24h');
  assert.ok((await call({ action: 'list', environment: '', period: '7d', status: 'resolved' })).ok);
  assert.equal(urls.at(-1)?.searchParams.get('query'), 'is:resolved lastSeen:-7d');
  for (const period of ['14d', '30d']) {
    assert.ok((await call({ action: 'list', environment: '', period })).ok);
    assert.equal(urls.at(-1)?.searchParams.get('query'), 'is:unresolved lastSeen:-' + period);
  }
  assert.deepEqual((await call({ action: 'issue', issueId: '21', environment: 'prod' })).result,
    { environment: 'prod', stack: 'Error · Parse\nmain.ts · 2' });
  const reply = await market.command({ command: 'plugin_sentry', id, action: 'sentry_list_issues' });
  assert.ok(reply.ok && !JSON.stringify(reply.result).includes('"level"'));
  assert.deepEqual(fs.readdirSync(root), []);
});

test('DBHub refuses live SQLite WAL without reading stale rows or replacing the active profile', async t => {
  const { root, call } = fixture(t, 'dbhub');
  const { DatabaseSync } = await import('node:sqlite');
  const file = path.join(root, 'private.sqlite');
  const db = new DatabaseSync(file);
  const save = { action: 'save', name: 'original', schema: 'main', timeout: 5000,
    dsn: 'sqlite:///' + file.replaceAll('\\', '/') };
  const preview = { action: 'preview', name: 'original', schema: 'main', table: 'items' };
  try {
    db.exec('CREATE TABLE items (id INTEGER)');
    assert.equal((await call(save)).ok, true);
    db.exec('PRAGMA journal_mode=WAL; INSERT INTO items VALUES (42)');
    const before = fs.readFileSync(file + '-wal');
    assert.ok(before.length);
    for (const input of [preview, { action: 'tables' }, { ...save, name: 'replacement' }]) {
      const result = await call(input);
      assert.equal(result.ok, false);
      assert.equal(result.code, 'PLUGIN_SQLITE_ACTIVE_WAL');
      assert.equal(result.incomplete, true);
      assert.match(result.message!, /WAL.*一致快照.*checkpoint.*合并 WAL/);
      assert.ok(!JSON.stringify(result).includes('private.sqlite'));
    }
    assert.deepEqual(fs.readFileSync(file + '-wal'), before);
    assert.deepEqual((await call({ action: 'settings' })).result,
      { profiles: [{ name: 'original', schema: 'main', timeout: 5000 }] });
  } finally { db.close(); }
  assert.deepEqual(((await call(preview)).result as { rows: string[][] }).rows, [['42']]);
  fs.writeFileSync(file + '-journal', '');
  const blocked = await call(preview);
  assert.equal(blocked.ok, false);
  assert.doesNotMatch(blocked.message!, /WAL|private.sqlite/);
});

test('Sentry bindings accept only global projects and never copy the global token', async t => {
  const id = 'sentry-observability';
  const { root, market } = fixture(t, id);
  const global = path.join(root, '..', 'config', 'plugin-settings', 'global');
  fs.mkdirSync(global, { recursive: true });
  const file = path.join(global, id + '.json');
  const settings = JSON.stringify({ enabled: true, values: { projectSlug: 'web, pc', authToken: 'global-secret' } });
  fs.writeFileSync(file, settings);
  const bind = (value: string) => market.command({ command: 'plugin_config_set', id, key: 'boundProject', value });
  assert.ok((await bind('pc')).ok);
  assert.equal((await bind('other')).ok, false);
  const result = await market.command({ command: 'plugin_config_get', id });
  assert.ok(result.ok);
  assert.deepEqual(result.result, { id, values: { boundProject: 'pc' } });
  assert.ok((await bind('')).ok);
  assert.equal(fs.readFileSync(file, 'utf8'), settings);
  assert.deepEqual(fs.readdirSync(root), []);
});
