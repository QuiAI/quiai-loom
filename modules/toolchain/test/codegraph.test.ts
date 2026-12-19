import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test, type TestContext } from 'node:test';
import { parsePluginArgs } from '../src/cli/plugin-cli.js';
import { PluginMarket } from '../src/plugins/market.js';
import { ShadowWorkspace } from '../src/workspace/shadow-workspace.js';

function fixture(t: TestContext) {
  const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'loom-codegraph-')));
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  const root = path.join(base, 'sample project');
  fs.mkdirSync(root);
  const ws = new ShadowWorkspace(root, path.join(base, 'cache'));
  const market = new PluginMarket(ws, path.join(base, 'config'));
  const invoke = (...args: string[]) => market.command(parsePluginArgs(['codegraph', ...args, '--project', root, '--json']).params);
  return { root, ws, market, invoke };
}

test('CodeGraph is opt-in and rejects global, flag injection and unapproved commands', async t => {
  const { market, invoke } = fixture(t);
  assert.throws(() => parsePluginArgs(['codegraph', 'build', '--global']));
  assert.equal(market.runtime.enabled('codegraph'), false);
  assert.equal((await invoke('status')).ok, false);
  market.runtime.enable('codegraph', true);
  for (const args of [['init'], ['install'], ['sync', '/tmp'], ['query', '--path'], ['query', 'x', '--file', 'a']]) {
    const reply = await invoke(...args);
    assert.ok(!reply.ok && reply.incomplete && reply.code === 'INVALID_PLUGIN_REQUEST');
  }
  assert.deepEqual(await invoke('status'), { ok: true, result: { built: false } });
});

test('CodeGraph CLI keeps the host clean, shares desktop results and rejects stale snapshots', {
  skip: !process.env.QUITEER_CODEGRAPH_CLI && 'Set QUITEER_CODEGRAPH_CLI to the 1.6.7 npm shim',
}, async t => {
  const { root, ws, market, invoke } = fixture(t);
  execFileSync('git', ['init', '-q'], { cwd: root });
  fs.writeFileSync(path.join(root, '.gitignore'), 'private.ts\n');
  fs.writeFileSync(path.join(root, 'private.ts'), 'export function privateHidden() {}');
  const file = path.join(root, 'index.ts');
  fs.writeFileSync(file, 'export function targetFn() { return 1; }\nexport function firstFn() { return targetFn(); }\n');
  const before = fs.readdirSync(root);
  assert.equal((await market.command({ command: 'plugin_doctor', id: 'codegraph' })).ok, true);
  market.runtime.enable('codegraph', true);
  const build = await invoke('build');
  assert.ok(build.ok, JSON.stringify(build));
  assert.equal((build.result as { fileCount: number }).fileCount, 1);
  const read = await invoke('callers', 'targetFn');
  assert.ok(read.ok && JSON.stringify(read.result).includes('firstFn'));
  assert.deepEqual(await market.desktopData('codegraph', { args: ['callers', 'targetFn'] }), read);
  for (const action of ['query', 'callees', 'impact']) assert.ok((await invoke(action, 'firstFn')).ok);
  const missing = await invoke('callers', 'privateHidden');
  assert.ok(!missing.ok && missing.incomplete && missing.code === 'CODEGRAPH_SYMBOL');
  fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replace('firstFn', 'otherFn'));
  const stale = await invoke('callers', 'targetFn');
  assert.ok(!stale.ok && stale.incomplete && stale.code === 'CODEGRAPH_STALE');
  assert.ok((await invoke('sync')).ok);
  const actual = JSON.stringify(await invoke('callers', 'targetFn'));
  assert.match(actual, /otherFn/);
  assert.doesNotMatch(actual, /firstFn/);
  assert.deepEqual(fs.readdirSync(root), before);
  assert.equal(fs.readFileSync(path.join(root, '.gitignore'), 'utf8'), 'private.ts\n');
  const cache = path.join(ws.paths.rootDir, 'plugins', 'codegraph');
  assert.equal(fs.readdirSync(cache, { recursive: true }).some(p => String(p).endsWith('index.ts')), false);
});
