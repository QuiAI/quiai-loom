import assert from 'node:assert/strict';
import test from 'node:test';
import { pluginCatalogMeta } from '../modules/pluginCatalogMeta';
import { cellText, issueTodo } from '../services/pluginData';

test('只有五个专属插件注册页面，七个后台工具仅在市场管理', () => {
  const plugins = Object.values(pluginCatalogMeta);
  assert.deepEqual(plugins.filter(p => p.surface === 'tab' && p.page).map(p => p.label).sort(),
    ['AI 接入', '飞书', '蓝湖原型', 'Sentry', 'DBHub'].sort());
  assert.equal(plugins.filter(p => p.surface === 'detail-only' && !p.page).length, 7);
  assert.equal(plugins.length, 12);
});

test('Sentry 转待办保留创建标识与排查信息', () => {
  const issue = { id: '7', title: ' 读取失败 ', project: 'web', url: 'https://example.org/issues/7/', count: 4, lastSeen: '' };
  assert.deepEqual(issueTodo(issue, { environment: 'prod', stack: 'at load (main.ts:1)' }, 'same-key'), {
    title: '读取失败', creationKey: 'same-key',
    note: 'Sentry #7 · web\n环境 · prod\nhttps://example.org/issues/7/\nat load (main.ts:1)',
  });
});

test('DBHub 预览区分空值、空字符串、零值和结构化内容', () => {
  assert.deepEqual([null, '', 0, false, { id: 42 }].map(cellText), ['NULL', '', '0', 'false', '{"id":42}']);
});
