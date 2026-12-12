import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { once } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { PluginMarket } from '../src/plugins/market.js';
import { ShadowWorkspace } from '../src/workspace/shadow-workspace.js';
import { parsePluginArgs } from '../src/cli/plugin-cli.js';

test('Sentry lifecycle, scoped GETs, release filtering and deterministic redacted packets', async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'loom-sentry-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const project = path.join(root, 'host');
  fs.mkdirSync(project);
  const ws = new ShadowWorkspace(project, path.join(root, 'cache'));
  const packaged = process.env.LOOM_TEST_PACKAGED_TOOLCHAIN;
  const Market = packaged
    ? (await import(pathToFileURL(path.join(packaged, 'dist/plugins/market.js')).href)).PluginMarket as typeof PluginMarket
    : PluginMarket;
  const market = new Market(ws, path.join(root, 'config'));
  const id = 'sentry-observability';
  const token = 'sensitive-test-token';
  const captured: URL[] = [];
  let deniedStatus = 0;
  const server = createServer((req, res) => {
    const url = new URL(req.url!, 'http://localhost');
    captured.push(url);
    assert.equal(req.method, 'GET');
    if (req.headers.authorization !== 'Bearer ' + token) {
      res.writeHead(401).end(token);
      return;
    }
    if (deniedStatus && url.pathname === '/api/0/projects/org/ui/issues/') {
      res.writeHead(deniedStatus).end(token);
      return;
    }
    const issue = { id: '19', project: { slug: 'backend' }, title: token, status: 'unresolved',
      count: '2', userCount: 1, lastSeen: '2026-01-02', permalink: 'https://sentry.example/issues/19/' };
    const routes: Record<string, unknown> = {
      '/api/0/': { auth: { scopes: ['project:read'] } },
      '/api/0/projects/org/backend/': { slug: 'backend' }, '/api/0/projects/org/ui/': { slug: 'ui' },
      '/api/0/projects/org/backend/issues/': [issue], '/api/0/projects/org/ui/issues/': [],
      '/api/0/organizations/org/issues/19/': issue,
      '/api/0/organizations/org/issues/19/events/latest/': { eventID: 'latest', entries: [
        { type: 'exception', data: { values: [{ type: 'Error', value: token, stacktrace: {
          frames: [{ filename: 'app.ts', function: 'run', lineNo: 9, context: [[9,'throw err']] }],
        } }] } }, { type: 'breadcrumbs', data: { values: Array.from({ length: 22 }, (_, i) => ({ message: String(i) })) } },
      ], tags: [{ key: 'release', value: 'v1' }, { key: 'os', value: 'Linux' }, { key: 'runtime', value: 'node' }] },
    };
    if (!(url.pathname in routes)) res.writeHead(404);
    res.end(JSON.stringify(routes[url.pathname]));
  }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  const call = async (command: string, args = {}) => {
    const result = await market.command({ command, id, ...args });
    assert.ok(!JSON.stringify(result).includes(token));
    return result;
  };
  const missing = await call('plugin_doctor');
  assert.ok(!missing.ok && missing.doctor);
  assert.equal(missing.doctor.checks[0].missingRequired, 'configuration');
  assert.equal(captured.length, 0);
  for (const [key, value] of Object.entries({ baseUrl: 'http://127.0.0.1:' + address.port,
    orgSlug: 'org', projectSlug: 'ui, backend', environment: 'production', authToken: 'wrong' })) {
    assert.ok((await call('plugin_config_set', { key, value })).ok);
  }
  const denied = await call('plugin_doctor');
  assert.ok(!denied.ok && denied.doctor);
  assert.equal(denied.doctor.checks[0].detail, 'Sentry HTTP 401');
  assert.equal(denied.doctor.checks[0].missingRequired, undefined);
  await call('plugin_config_set', { key: 'authToken', value: '' });
  const envToken = process.env.SENTRY_AUTH_TOKEN;
  try {
    delete process.env.SENTRY_AUTH_TOKEN;
    const noToken = await call('plugin_doctor');
    assert.ok(!noToken.ok && noToken.doctor);
    assert.equal(noToken.doctor.checks[0].missingRequired, 'configuration');
    assert.equal(captured.length, 1);
    process.env.SENTRY_AUTH_TOKEN = token;
    assert.ok((await call('plugin_doctor')).ok);
  } finally {
    if (envToken === undefined) delete process.env.SENTRY_AUTH_TOKEN;
    else process.env.SENTRY_AUTH_TOKEN = envToken;
  }
  await call('plugin_config_set', { key: 'authToken', value: token });
  assert.ok((await call('plugin_doctor')).ok);
  const query = (action: string, input = {}) => call('plugin_sentry', { action, input });
  assert.equal((await query('sentry_list_issues')).ok, false);
  await call('plugin_enable');
  assert.equal((await call('plugin_sentry', { action: 'sentry_list_issues', caller: 'mcp', input: {} })).ok, false);
  const listed = await query('sentry_list_issues', { sort: 'freq' });
  assert.ok(listed.ok && 'issues' in listed.result && listed.result.issues?.length === 1);
  assert.equal(captured.at(-1)?.searchParams.get('sort'), 'freq');
  assert.equal(captured.at(-1)?.searchParams.get('query'), 'is:unresolved');
  assert.equal(captured.at(-1)?.searchParams.get('environment'), 'production');
  assert.ok((await query('sentry_release_regressions', { release: 'v1' })).ok);
  assert.equal(captured.at(-1)?.searchParams.get('query'), 'is:unresolved firstRelease:"v1"');
  const crash = await query('sentry_get_crash_packet', { issueId: '19' });
  assert.deepEqual(crash, await query('sentry_get_crash_packet', { issueId: '19' }));
  assert.ok(crash.ok && 'markdown' in crash.result);
  const packet = JSON.parse(JSON.stringify(crash.result.packet));
  assert.match(crash.result.markdown!, /app\.ts:9 \(run\)\n    9  throw err/);
  assert.match(crash.result.markdown!, /## Breadcrumbs\n- 2\n- 3/);
  assert.deepEqual(packet.errors, [{ type: 'Error', message: '[redacted]', frames: [
    { file: 'app.ts', function: 'run', line: 9, context: [[9,'throw err']] },
  ] }]);
  assert.deepEqual(packet.breadcrumbs.map((b: {message:string}) => b.message), Array.from({length:20}, (_,i) => String(i+2)));
  assert.deepEqual([packet.os,packet.runtime,packet.release], ['Linux','node','v1']);
  assert.deepEqual(await query('recent'), listed);
  deniedStatus = 403;
  const deniedIssues = await call('plugin_doctor', { disableMissing: true });
  assert.ok(!deniedIssues.ok && deniedIssues.doctor && !deniedIssues.toggle);
  assert.equal(deniedIssues.doctor.checks[0].status, 'pass');
  const issuesCheck = deniedIssues.doctor.checks.find(c => c.key === 'issues');
  assert.equal(issuesCheck?.status, 'fail');
  assert.match(issuesCheck?.detail ?? '', /ui.*403.*event:read/);
  assert.equal(issuesCheck?.missingRequired, undefined);
  for (let i = 0; i < 4; i++) {
    const forbidden = await query('sentry_list_issues');
    assert.ok(!forbidden.ok && forbidden.incomplete && forbidden.code === 'PLUGIN_ACCESS_DENIED');
    assert.match(forbidden.message, /403.*event:read/);
  }
  deniedStatus = 401;
  const expired = await query('sentry_list_issues');
  assert.ok(!expired.ok && expired.code === 'PLUGIN_AUTH_REQUIRED');
  assert.equal(market.runtime.state(id).consecutiveFailures, 0);
  assert.deepEqual(await query('recent'), listed);
  deniedStatus = 0;
  assert.ok((await call('plugin_config_set', { key: 'environment', value: '' })).ok);
  assert.ok((await query('sentry_list_issues')).ok);
  assert.equal(captured.at(-1)?.searchParams.has('environment'), false);
  for (const name of ['plugin_logs','plugin_status','plugin_config_get','plugin_cache_clear','plugin_recover','plugin_disable'])
    assert.ok((await call(name)).ok);
  assert.deepEqual(fs.readdirSync(project), []);
  assert.throws(() => parsePluginArgs(['config','set',id,'--key','authToken','--value',token]));
  assert.ok(parsePluginArgs(['config','set',id,'--key','authToken','--stdin']).fromStdin);
});

test('Sentry remains CLI-only across enable and disable in an MCP session', async t => {
  const { Client } = await import('@modelcontextprotocol/sdk/client/index.js');
  const { StdioClientTransport } = await import('@modelcontextprotocol/sdk/client/stdio.js');
  const { setTimeout: delay } = await import('node:timers/promises');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'loom-sentry-mcp-'));
  const project = path.join(root, 'host');
  fs.mkdirSync(project);
  const ws = new ShadowWorkspace(project, path.join(root,'cache'));
  const market = new PluginMarket(ws, path.join(root,'.config','quiteer-loom'));
  const client = new Client({ name: 'sentry-test', version: '1' });
  t.after(async () => { await client.close(); fs.rmSync(root, { recursive: true, force: true }); });
  await client.connect(new StdioClientTransport({
    command: process.execPath, args: ['--import','tsx',fileURLToPath(new URL('../src/mcp/server.ts', import.meta.url)),'--project',project],
    env: { HOME: root, USERPROFILE: root, SHADOW_TOOLCHAIN_CACHE_DIR: path.join(root,'cache') },
  }));
  const names = async () => (await client.listTools()).tools.filter(tool => tool.name.startsWith('sentry-observability_'));
  assert.equal((await names()).length, 0);
  for (const enabled of [true,false]) {
    assert.ok((await market.command({ command: enabled ? 'plugin_enable' : 'plugin_disable', id: 'sentry-observability' })).ok);
    await delay(350);
    assert.equal((await names()).length, 0);
  }
});
