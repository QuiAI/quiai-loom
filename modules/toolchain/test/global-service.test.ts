import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { createShadowMcpServer } from '../src/mcp/server.js';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { ShadowToolchainDaemon } from '../src/daemon/daemon.js';
import { IpcClient, IpcMethodNotFound } from '../src/ipc/client.js';
import { listWorkspaceTodos } from '../src/tools/todos.js';
import { globalServiceRoot, ShadowWorkspace } from '../src/workspace/shadow-workspace.js';

test('personal service runs without a repository, exposes no project operations and shares its todos', async t => {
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
  assert.equal((await client.health()).todoScope, 'global');
  for (const method of ['get_project_context', 'create_snapshot', 'list_sources', 'acquire_file_locks'] as const) {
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
    [['', [created.id]]]);
  assert.deepEqual(listWorkspaceTodos(new ShadowWorkspace(project, cacheBaseDir)).map(item => item.id), [created.id]);
  assert.deepEqual(fs.readdirSync(project), []);
  assert.deepEqual(fs.readdirSync(root), []);
});

test('MCP clients in unrelated directories share the global queue without a project daemon', async t => {
  const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'loom-global-mcp-')));
  t.mock.method(os, 'homedir', () => home);
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const cache = path.join(home, 'cache');
  async function connect(name: string) {
    const dir = path.join(home, name);
    fs.mkdirSync(dir);
    const server = createShadowMcpServer(dir, 'codex', cache);
    const [front, back] = InMemoryTransport.createLinkedPair();
    const client = new Client({ name: 'todo-test', version: '1.0' });
    await server.connect(back);
    await client.connect(front);
    return client;
  }
  const a = await connect('中文目录');
  const b = await connect('second');
  const call = async (client: Client, name: string, args: Record<string, unknown>) => {
    const result = await client.callTool({ name, arguments: args });
    assert.ok(!result.isError, JSON.stringify(result.content));
    return result.structuredContent;
  };
  const read = async (client: Client) =>
    (await call(client, 'list_todos', { includeDetails: true }) as { todos: { id: string; title: string; status: string }[] }).todos;
  try {
    await call(a, 'add_todo', { title: '跨目录' });
    const [task] = await read(b);
    assert.equal(task.title, '跨目录');
    await call(b, 'update_todo', { id: task.id, title: '已修改' });
    assert.equal((await read(a))[0].title, '已修改');
    await call(a, 'update_todo_status', { id: task.id, status: 'done' });
    assert.equal((await read(b))[0].status, 'done');
    await call(b, 'delete_todo', { id: task.id });
    assert.deepEqual(await read(a), []);
  } finally {
    await Promise.all([a.close(), b.close()]);
  }
});
