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
  const tree = () => new Set(fs.readdirSync(home, { recursive: true, encoding: 'utf8' }));
  const service = () => new ShadowWorkspace(globalServiceRoot(), cache);
  return { home, cache, registry, project, register, tree, service };
}

const todo = (title: string) => ({ id: 'T-01', title, priority: 'normal', status: 'pending', createdAt: '2026-01-01' });

test('all todos retain queue identity, attachments and revisions without touching worktrees or starting daemons', t => {
  const { service, project, register, tree } = fixture(t);
  const shared = service();
  const a = project('A');
  const nested = project('secondary');
  const b = project(process.platform === 'win32' ? 'B' : ' B\\name ');
  const empty = project('empty');
  register([
    { name: 'Alpha', path: a.paths.projectRoot, folders: [a.paths.projectRoot, nested.paths.projectRoot] },
    { name: 'Alias', path: a.paths.projectRoot + path.sep + '.' },
    { name: 'Beta', path: b.paths.projectRoot },
    { name: 'Empty', path: empty.paths.projectRoot },
    { name: 'Global alias', path: shared.paths.projectRoot },
  ]);
  const attachment = { id: 'att-a', path: path.join(a.paths.rootDir, 'assets-pool', 'a.png') };
  store(shared, [todo('shared')]);
  store(a, { nextSeq: 2, items: [{ ...todo('A'), attachments: [attachment], revision: 9 }] });
  store(nested, [todo('stale secondary')]);
  store(b, [{ ...todo('B'), status: 'done' }]);
  const before = tree();
  const { groups, incomplete } = listAllTodos(shared);
  assert.equal(incomplete, false);
  assert.deepEqual(groups.map(g => [g.workspace, g.projectRoot, g.todoProjectHash]), [
    ['全局', '', shared.paths.projectHash], ['Alpha', a.paths.projectRoot, a.paths.projectHash],
    ['Beta', b.paths.projectRoot, b.paths.projectHash], ['Empty', empty.paths.projectRoot, empty.paths.projectHash],
  ]);
  assert.deepEqual(groups.map(g => g.todos.map(item => [item.id, item.title, item.revision])),
    [[['T-01', 'shared', 0]], [['T-01', 'A', 9]], [['T-01', 'B', 0]], []]);
  assert.deepEqual(groups[1].todos[0].attachments, [attachment]);
  assert.equal(groups[2].todos[0].status, 'done');
  assert.throws(() => listAllTodos(a), /只有全局服务/);
  assert.deepEqual(tree(), before);
  assert.equal(fs.existsSync(empty.paths.rootDir), false);
  register([{ name: 'Beta', path: b.paths.projectRoot }]);
  assert.deepEqual(listAllTodos(shared).groups.map(group => group.workspace), ['全局', 'Beta']);
});

test('missing directories, ownership conflicts and damaged stores do not hide readable queues', t => {
  const { home, service, project, register, registry, tree } = fixture(t);
  const shared = service();
  const good = project('good');
  const bad = project('bad');
  const ambiguous = project('ambiguous');
  store(shared, [todo('global')]);
  store(good, [todo('still readable')]);
  store(bad, { invalid: true });
  register([
    { name: 'Deleted', path: path.join(home, 'gone') },
    { name: 'Damaged', path: bad.paths.projectRoot },
    { name: 'Valid', path: good.paths.projectRoot, folders: [good.paths.projectRoot, ambiguous.paths.projectRoot] },
    { name: 'Ambiguous', path: ambiguous.paths.projectRoot },
    { name: 'Invalid relative', path: '.' },
  ]);
  const before = tree();
  const result = listAllTodos(shared);
  assert.equal(result.incomplete, true);
  assert.match(result.error!, /绝对路径/);
  assert.deepEqual(result.groups.map(group => group.todos.map(item => item.title)), [['global'], [], [], ['still readable'], []]);
  assert.match(result.groups[1].error!, /目录/);
  assert.match(result.groups[2].error!, /读取/);
  assert.match(result.groups[4].error!, /冲突/);
  assert.deepEqual(tree(), before);
  fs.writeFileSync(registry, '{');
  const invalid = listAllTodos(shared);
  assert.equal(invalid.incomplete, true);
  assert.match(invalid.error!, /登记/);
  assert.equal(invalid.groups[0].todos[0].title, 'global');
  register([{ name: 'Good', path: good.paths.projectRoot }]);
  store(shared, [{ title: 'missing id' }]);
  const brokenGlobal = listAllTodos(shared);
  assert.equal(brokenGlobal.incomplete, true);
  assert.match(brokenGlobal.groups[0].error!, /全局/);
  assert.equal(brokenGlobal.groups[1].todos[0].title, 'still readable');
  for (const malformed of [[todo('one'), todo('same id')], [{ ...todo('broken'), attachments: {} }]]) {
    store(shared, malformed);
    const response = listAllTodos(shared);
    assert.match(response.groups[0].error!, /数据格式/);
    assert.equal(response.groups[1].todos[0].title, 'still readable');
  }
});

test('all-todos CLI reads without creating service state and exits nonzero with partial results', t => {
  const { home, cache, service, project, register, tree } = fixture(t);
  const cli = fileURLToPath(new URL('../src/cli/daemon-cli.ts', import.meta.url));
  const run = (status: number, ...args: string[]) => {
    const before = tree();
    const result = spawnSync(process.execPath, ['--import', import.meta.resolve('tsx'), cli, 'all-todos', '--json', ...args], {
      cwd: home, env: { ...process.env, HOME: home, USERPROFILE: home, SHADOW_TOOLCHAIN_CACHE_DIR: cache,
        SHADOW_TOOLCHAIN_PROJECT: home }, windowsHide: true, encoding: 'utf8', timeout: 30_000,
    });
    assert.equal(result.status, status, result.stderr + result.stdout);
    assert.deepEqual(tree(), before);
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
  const partial = run(1);
  assert.equal(partial.code, 'ALL_TODOS_INCOMPLETE');
  assert.equal(partial.incomplete, true);
  assert.equal(partial.result.groups[1].todos[0].title, 'local');
  assert.match(partial.result.groups[2].error, /失效/);
  assert.equal(run(1, '--project', good.paths.projectRoot).code, 'ALL_TODOS_ERROR');
});
