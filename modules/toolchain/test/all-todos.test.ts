import { createHash } from 'node:crypto';
import { addWorkspaceTodo, deleteWorkspaceTodo, editWorkspaceTodo, listWorkspaceTodos } from '../src/tools/todos.js';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test, { type TestContext } from 'node:test';
import { fileURLToPath } from 'node:url';
import { listAllTodos } from '../src/tools/all-todos.js';
import { globalServiceRoot, ShadowWorkspace } from '../src/workspace/shadow-workspace.js';

function store(workspace: ShadowWorkspace, data: unknown) {
  fs.mkdirSync(workspace.paths.rootDir, { recursive: true });
  fs.writeFileSync(path.join(workspace.paths.rootDir, 'todos.json'), JSON.stringify(data));
}

function fixture(t: TestContext) {
  const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'loom-all-todos-')));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  t.mock.method(os, 'homedir', () => home);
  const cache = path.join(home, 'alternate-cache');
  const registry = path.join(home, '.config', 'quiteer-loom', 'workspaces.json');
  const project = (name: string) => {
    const root = path.join(home, name);
    fs.mkdirSync(root);
    return new ShadowWorkspace(root, cache);
  };
  const register = (rows: unknown) => fs.writeFileSync(registry, JSON.stringify(rows));
  const service = () => new ShadowWorkspace(globalServiceRoot(), cache);
  return { home, cache, registry, project, register, service };
}

const todo = (title: string) => ({ id: 'T-01', title, priority: 'normal', status: 'pending', createdAt: '2026-01-01' });

test('legacy queues merge once with unique IDs and intact images, status and revisions', t => {
  const { service, project, register } = fixture(t);
  const shared = service();
  const a = project('中文目录');
  const b = project('B');
  register([{ name: 'A', path: a.paths.projectRoot }, { name: 'Alias', path: a.paths.projectRoot }, { path: b.paths.projectRoot }]);
  const pool = path.join(a.paths.rootDir, 'assets-pool');
  fs.mkdirSync(pool, { recursive: true });
  const sha256 = createHash('sha256').update('image').digest('hex');
  const file = path.join(pool, sha256.slice(0, 16) + '.png');
  fs.writeFileSync(file, 'image');
  const attachment = { id: 'att-a', path: file, sha256 };
  store(shared, [todo('shared')]);
  store(a, { nextSeq: 2, items: [{ ...todo('A'), attachments: [attachment], revision: 9 }] });
  store(b, [{ ...todo('B'), status: 'done' }]);
  const original = fs.readFileSync(path.join(a.paths.rootDir, 'todos.json'));
  const { groups, incomplete } = listAllTodos(shared);
  assert.equal(incomplete, false);
  assert.equal(groups.length, 1);
  const rows = groups[0].todos;
  assert.equal(rows.length, 3);
  assert.equal(new Set(rows.map(item => item.id)).size, 3);
  const imported = rows.find(item => item.title === 'A')!;
  const copy = imported.attachments![0].path;
  assert.equal(path.dirname(copy), path.join(shared.paths.rootDir, 'assets-pool'));
  assert.equal(fs.readFileSync(copy, 'utf8'), 'image');
  assert.equal(imported.revision, 9);
  assert.equal(rows.find(item => item.title === 'B')!.status, 'done');
  assert.deepEqual(listWorkspaceTodos(b), rows);
  editWorkspaceTodo(a, { id: imported.id, status: 'done', expectedRevision: 9 });
  assert.equal(listWorkspaceTodos(b).find(item => item.id === imported.id)?.status, 'done');
  deleteWorkspaceTodo(b, imported.id);
  assert.equal(listWorkspaceTodos(shared).length, 2);
  assert.deepEqual(fs.readFileSync(path.join(a.paths.rootDir, 'todos.json')), original);
  assert.equal(fs.readFileSync(file, 'utf8'), 'image');
  assert.deepEqual(fs.readdirSync(a.paths.projectRoot), []);
  assert.throws(() => listAllTodos(a), /只有全局服务/);
});

test('a damaged queue aborts import without overwriting the existing global queue', t => {
  const { service, project } = fixture(t);
  const shared = service();
  const bad = project('bad');
  store(shared, [todo('global')]);
  store(bad, { invalid: true });
  assert.equal(listAllTodos(shared).incomplete, true);
  assert.throws(() => addWorkspaceTodo(bad, { title: 'blocked' }), /无法读取待办存储/);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(shared.paths.rootDir, 'todos.json'), 'utf8')), [todo('global')]);
  store(bad, [todo('repaired')]);
  assert.equal(listWorkspaceTodos(bad).length, 2);
});

test('CLI migration survives process restarts and deletion without reimport', t => {
  const { home, cache, service, project, register } = fixture(t);
  const cli = fileURLToPath(new URL('../src/cli/daemon-cli.ts', import.meta.url));
  const run = (status: number, ...args: string[]) => {
    const result = spawnSync(process.execPath, ['--import', import.meta.resolve('tsx'), cli, 'all-todos', '--json', ...args], {
      cwd: home, env: { ...process.env, HOME: home, USERPROFILE: home, SHADOW_TOOLCHAIN_CACHE_DIR: cache,
        SHADOW_TOOLCHAIN_PROJECT: home }, windowsHide: true, encoding: 'utf8', timeout: 30_000,
    });
    assert.equal(result.status, status, result.stderr + result.stdout);
    return JSON.parse(result.stdout);
  };
  const empty = run(0);
  assert.equal(empty.ok, true);
  assert.deepEqual(empty.result.groups, [{ projectRoot: '', workspace: '全局', todos: [] }]);
  const shared = service();
  const good = project('good');
  store(shared, [todo('global')]);
  store(good, [todo('local')]);
  register([{ name: 'Valid', path: good.paths.projectRoot }, { name: 'Gone', path: path.join(home, 'gone') }]);
  const merged = run(0);
  const items = merged.result.groups[0].todos;
  assert.deepEqual(items.map((item: { title: string }) => item.title), ['global', 'local']);
  assert.deepEqual(run(0), merged);
  deleteWorkspaceTodo(shared, items[1].id);
  assert.equal(run(0).result.groups[0].todos.length, 1);
  assert.equal(run(1, '--project', good.paths.projectRoot).code, 'ALL_TODOS_ERROR');
});
