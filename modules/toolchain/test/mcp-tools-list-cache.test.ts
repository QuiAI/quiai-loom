import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { PluginMarket } from '../src/plugins/market.js';
import { ShadowWorkspace } from '../src/workspace/shadow-workspace.js';

function fixture(t: test.TestContext) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'loom-mcp-cache-')));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const project = path.join(root, 'host');
  const config = path.join(root, 'settings');
  fs.mkdirSync(project);
  const dir = path.join(config, 'plugins', 'cache-fixture');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'server.mjs'), `
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
const dir = process.env.QUITEER_PLUGIN_CACHE_DIR;
if (dir) fs.appendFileSync(path.join(dir, 'starts.log'), 'start\\n');
const rl = readline.createInterface({ input: process.stdin });
rl.on('line', line => {
  const { id, method, params } = JSON.parse(line);
  if (id === undefined) return;
  const result = method === 'initialize'
    ? { protocolVersion: params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'fixture', version: '1' } }
    : method === 'tools/list' ? { tools: [{ name: 'ping', inputSchema: { type: 'object' } }] }
    : { content: [{ type: 'text', text: 'pong' }] };
  console.log(JSON.stringify({ jsonrpc: '2.0', id, result }));
});
`);
  fs.writeFileSync(path.join(dir, 'plugin.json'), JSON.stringify({
    manifestVersion: 1, id: 'cache-fixture', name: 'Cache Fixture', version: '1.0.0', description: 'MCP cache fixture',
    category: 'ai-knowledge', tags: [], recommendedForStacks: [], runtimeMode: 'mcp-bridge', uiSurface: 'toggle',
    mcpServer: { command: 'node', args: ['server.mjs'] },
  }));
  const workspace = new ShadowWorkspace(project, path.join(root, 'cache'));
  const market = new PluginMarket(workspace, config);
  const starts = () => {
    const file = path.join(workspace.paths.rootDir, 'plugins', 'cache-fixture', 'starts.log');
    return fs.existsSync(file) ? fs.readFileSync(file, 'utf8').trim().split('\n').filter(Boolean).length : 0;
  };
  return { market, starts };
}

test('plugin tools/list is cached until the plugin lifecycle changes', async t => {
  const { market, starts } = fixture(t);
  market.runtime.enable('cache-fixture', true);
  const list = () => market.command({ command: 'plugin_mcp', id: 'cache-fixture', request: { method: 'tools/list' } });
  const first = await list();
  assert.ok(first.ok && Array.isArray(first.result.tools));
  assert.deepEqual(first.result.tools.map(tool => tool.name), ['cache-fixture_ping']);
  assert.equal(starts(), 1);
  const second = await list();
  assert.ok(second.ok && Array.isArray(second.result.tools));
  assert.deepEqual(second.result.tools.map(tool => tool.name), ['cache-fixture_ping']);
  assert.equal(starts(), 1, 'second discovery must reuse the cached tool list');

  const call = await market.command({ command: 'plugin_mcp', id: 'cache-fixture',
    request: { method: 'tools/call', params: { name: 'cache-fixture_ping', arguments: {} } } });
  assert.ok(call.ok);
  assert.equal(starts(), 2, 'tool calls still spawn the upstream server');
  assert.equal((await list()).ok, true);
  assert.equal(starts(), 2);

  assert.equal((await market.command({ command: 'plugin_disable', id: 'cache-fixture' })).ok, true);
  assert.equal((await market.command({ command: 'plugin_enable', id: 'cache-fixture' })).ok, true);
  assert.equal((await list()).ok, true);
  assert.equal(starts(), 3, 'toggling the plugin invalidates cached discovery');
});
