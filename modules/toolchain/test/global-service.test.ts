import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { ShadowToolchainDaemon } from '../src/daemon/daemon.js';
import { IpcClient, IpcMethodNotFound } from '../src/ipc/client.js';
import { listWorkspaceTodos } from '../src/tools/todos.js';
import { globalServiceRoot, ShadowWorkspace } from '../src/workspace/shadow-workspace.js';

test('personal service runs without a repository, exposes no project operations and isolates its todos', async t => {
  const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'loom-home-')));
  t.mock.method(os, 'homedir', () => home);
  const project = path.join(home, 'repo');
  fs.mkdirSync(project);
  const root = globalServiceRoot();
  const config = path.dirname(root);
  const cacheBaseDir = path.join(home, 'cache');
  const daemon = new ShadowToolchainDaemon({ projectRoot: root, cacheBaseDir });
  t.after(async () => {
    await daemon.stop();
    fs.rmSync(home, { recursive: true, force: true });
  });
  const health = await daemon.start();
  const client = new IpcClient(health.socketPath, { timeoutMs: 12000 });
  assert.equal((await client.health()).scope, 'global');
  assert.equal(health.engines.lint.active, false);
  assert.equal(health.engines.typecheck.active, false);
  for (const method of ['get_diagnostics', 'get_project_context', 'create_snapshot', 'list_sources', 'acquire_file_locks'] as const) {
    await assert.rejects(client.call(method), IpcMethodNotFound);
  }
  const list = await client.call<{ ok: boolean; result: { manifest: { id: string }; enabled: boolean }[] }>(
    'plugin_command', { command: 'plugin_list' },
  );
  assert.ok(list.ok && list.result.some(row => row.manifest.id === 'port-radar' && row.enabled));
  assert.ok(!list.result.some(row => row.manifest.id === 'git-safety' && row.enabled));
  assert.deepEqual(await client.call('global_sources', { action: 'list' }), { entries: [] });

  // A missing, broken or even misconfigured registry cannot redirect the personal queue.
  const registry = path.join(config, 'workspaces.json');
  fs.writeFileSync(registry, '{');
  const created = await client.call<{ id: string }>('add_todo', { title: 'Personal task' });
  fs.writeFileSync(registry, JSON.stringify([{ path: project, folders: [project, root] }]));
  const { todos } = await client.call<{ todos: { id: string }[] }>('list_todos');
  assert.deepEqual(todos.map(row => row.id), [created.id]);
  const all = await client.call<{ groups: { projectRoot: string; todos: { id: string }[] }[] }>('list_all_todos');
  assert.deepEqual(all.groups.map(group => [group.projectRoot, group.todos.map(item => item.id)]),
    [['', [created.id]], [project, []]]);
  assert.deepEqual(listWorkspaceTodos(new ShadowWorkspace(project, cacheBaseDir)), []);
  assert.deepEqual(fs.readdirSync(project), []);
  assert.deepEqual(fs.readdirSync(root), []);
});
