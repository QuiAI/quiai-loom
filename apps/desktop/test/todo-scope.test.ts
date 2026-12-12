import assert from 'node:assert/strict';
import { test } from 'node:test';
import { availableTodoScope, restoredTodoScope, scopedTodoKey } from '../src/components/todoScope';

const scopes = [
  { label: '全局', value: '__global__' },
  { label: '客户端', value: 'C:/team/a' },
  { label: '客户端', value: 'C:/team/b' },
];

test('todo IDs are unique across global and equally named workspaces', () => {
  const rows = scopes.map(({ label, value }) => ({
    projectRoot: value === '__global__' ? '' : value, workspace: label, id: 'T-001',
  }));
  assert.equal(new Set(rows.map(scopedTodoKey)).size, 3);
  const renamed = { ...rows[1], workspace: '重命名' };
  assert.equal(scopedTodoKey(renamed), scopedTodoKey(rows[1]));
  assert.notEqual(scopedTodoKey({ projectRoot: '/path:a', id: 'b' }), scopedTodoKey({ projectRoot: '/path', id: 'a:b' }));
});

test('a shared new-todo draft retains its selected destination across workspace changes', () => {
  const selected = scopes[1].value;
  assert.equal(restoredTodoScope(selected, '__global__'), selected);
  assert.equal(restoredTodoScope('__global__', selected), '__global__');
  assert.equal(restoredTodoScope(undefined, selected), selected);
  assert.equal(availableTodoScope(selected, scopes), true);
  assert.equal(availableTodoScope('__global__', scopes), true);
});

test('an unavailable or malformed destination cannot silently become a global todo', () => {
  const missing = 'C:/team/removed';
  const restored = restoredTodoScope(missing, '__global__');
  assert.equal(restored, missing);
  for (const value of [restored, '', null, false, { value: '__global__' }]) {
    assert.equal(availableTodoScope(restoredTodoScope(value, '__global__'), scopes), false);
  }
  assert.equal(availableTodoScope(restored, [...scopes, { label: '恢复登记', value: missing }]), true);
});
