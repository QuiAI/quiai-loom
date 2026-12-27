import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { clearMocks, mockConvertFileSrc, mockIPC } from '@tauri-apps/api/mocks';
import { feishuBridge } from '../src/bridge/feishu';
import { bridge } from '../src/bridge/tauri';
import { ShadowWorkspace } from '../../../modules/toolchain/src/workspace/shadow-workspace';
import { addWorkspaceTodo, editWorkspaceTodo, listWorkspaceTodos } from '../../../modules/toolchain/src/tools/todos';

test('reopening a Feishu table shares only in-flight reads and queues different tables per project', async t => {
  Object.defineProperty(globalThis, 'window', { configurable: true, value: {} });
  t.after(() => { clearMocks(); Reflect.deleteProperty(globalThis, 'window'); });
  const calls: string[] = [];
  let release!: () => void;
  const hold = new Promise<void>(resolve => { release = resolve; });
  mockIPC(async (cmd, payload) => {
    assert.equal(cmd, 'feishu_table');
    const { url, projectRoot } = payload as { url: string; projectRoot: string };
    calls.push(projectRoot + url);
    if (calls.length === 1) { await hold; throw new Error('read failed'); }
    return JSON.stringify({ title: projectRoot + url });
  });
  const a = feishuBridge.listTable('A', 'one');
  const other = feishuBridge.listTable('B', 'one');
  const joined = feishuBridge.listTable('A', 'one');
  assert.equal((await feishuBridge.listTable('A', 'two')).title, 'twoA');
  assert.deepEqual(calls, ['oneA', 'twoA']);
  const failures = Promise.all([assert.rejects(a, /read failed/), assert.rejects(joined, /read failed/)]);
  release();
  await failures;
  assert.equal((await other).title, 'oneB');
  assert.equal((await feishuBridge.listTable('A', 'one')).title, 'oneA');
  assert.deepEqual(calls, ['oneA', 'twoA', 'oneB', 'oneA']);
});

test('a stored screenshot previews after reopening and survives a title edit', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'loom-todo-preview-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  t.mock.method(os, 'homedir', () => dir);
  const project = path.join(dir, 'project');
  fs.mkdirSync(project);
  const cache = path.join(dir, 'cache');
  const image = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+j8ioAAAAASUVORK5CYII=';
  const created = addWorkspaceTodo(new ShadowWorkspace(project, cache), {
    title: '截图', attachments: [{ name: 'image.png', mimeType: 'image/png', dataBase64: image }],
  });
  const reopened = new ShadowWorkspace(project, cache);
  const [todo] = listWorkspaceTodos(reopened);
  const [picture] = todo.attachments!;
  assert.equal(todo.contentHtml, undefined);
  assert.ok(!Object.hasOwn(picture, 'previewUrl'));

  Object.defineProperty(globalThis, 'window', { configurable: true, value: {} });
  t.after(() => { clearMocks(); Reflect.deleteProperty(globalThis, 'window'); });
  mockIPC(cmd => {
    assert.equal(cmd, 'query_todos');
    return JSON.stringify({ ok: true, result: { todos: [{ ...todo, attachments: [{ ...picture, previewPath: picture.path }] }] } });
  });
  mockConvertFileSrc('windows');
  const result = await bridge.queryTodos();
  assert.equal(result.status, 'ready');
  const preview = new URL(result.data[0].attachments![0].previewUrl!);
  assert.equal(preview.hostname, 'asset.localhost');
  assert.equal(decodeURIComponent(preview.pathname.slice(1)), picture.path);
  assert.equal(fs.readFileSync(picture.path).toString('base64'), image);

  editWorkspaceTodo(reopened, { id: created.id, title: '改标题', attachments: [] });
  assert.deepEqual(listWorkspaceTodos(reopened)[0].attachments, [picture]);
  editWorkspaceTodo(reopened, { id: created.id, keepAttachmentIds: [] });
  assert.equal(listWorkspaceTodos(reopened)[0].attachments, undefined);
});
