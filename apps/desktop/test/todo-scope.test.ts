import assert from 'node:assert/strict';
import { test } from 'node:test';
import { clearMocks, mockIPC } from '@tauri-apps/api/mocks';
import { bridge } from '../src/bridge/tauri';

test('todo writes use the global queue and require matching revisions and acknowledgements', async t => {
  Object.defineProperty(globalThis, 'window', { configurable: true, value: {} });
  t.after(() => { clearMocks(); Reflect.deleteProperty(globalThis, 'window'); });
  const writes: unknown[] = [];
  mockIPC((cmd, args) => {
    assert.equal(cmd, 'edit_todo');
    writes.push(args);
    return { ok: true, result: { id: writes.length === 1 ? 'other' : 'T-1', status: 'done' } };
  });
  await assert.rejects(bridge.toggleTodoStatus('T-1', true), /修订号/);
  assert.equal(writes.length, 0);
  await assert.rejects(bridge.toggleTodoStatus('T-1', true, 0), /更新确认/);
  await bridge.toggleTodoStatus('T-1', true, 1);
  assert.deepEqual(writes, [0, 1].map(expectedRevision => ({ id: 'T-1', expectedRevision, status: 'done' })));
});

test('a malformed response cannot be treated as an empty global queue', async t => {
  Object.defineProperty(globalThis, 'window', { configurable: true, value: {} });
  t.after(() => { clearMocks(); Reflect.deleteProperty(globalThis, 'window'); });
  mockIPC(() => ({ ok: true, result: { groups: [] } }));
  assert.equal((await bridge.queryTodos()).status, 'error');
});
