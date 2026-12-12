import assert from 'node:assert/strict';
import test from 'node:test';
import { clientSummary, plainText } from '../modules/desktopFeedback';
import { recommendedRole } from '../modules/pluginCatalogMeta';
import { runtimeStates } from '../modules/pluginMarketplace';

test('technical states stay out of desktop feedback', () => {
  assert.equal(runtimeStates.degraded.label, '部分异常');
  assert.equal(runtimeStates.circuit_open.label, '已暂停（可一键恢复）');
  assert.equal(plainText('daemon / Sidecar / Harness / not_covered'), '本地服务 / 本地服务 / AI 工具 / 暂未纳入检查');
  assert.match(plainText('PLUGIN_CIRCUIT_OPEN shadow-check plugin recover'), /已暂停/);
  assert.doesNotMatch(plainText('PLUGIN_STORAGE_ERROR'), /PLUGIN/);
});

test('role choice favors specific project evidence and does not invent a match', () => {
  assert.equal(recommendedRole(['node'])?.id, 'frontend');
  assert.equal(recommendedRole(['node', 'dart'])?.id, 'client-cross');
  assert.equal(recommendedRole(['node', 'prisma'])?.id, 'backend-fullstack');
  assert.equal(recommendedRole([], true)?.id, 'backend-fullstack');
  assert.equal(recommendedRole([]), undefined);
});

test('one conflict never hides another verified tool or counts the conflicting tool twice', () => {
  const report = { enabled: true, project: '/app', agents: ['codex', 'cursor', 'deepseek'],
    errors: ['cursor · one：已有个人配置', 'cursor · two：已有个人配置'] };
  const installed = { codex: true, cursor: true, deepseek: false };
  const result = clientSummary(installed, report);
  assert.deepEqual(result.verified, ['codex']);
  assert.equal(result.summary, '已接入 1 个工具，1 个保留了你的个人配置');
  assert.equal(clientSummary(installed, { ...report, enabled: false }).verified.length, 0);
  assert.equal(clientSummary(installed, { ...report, errors: [] }).label, '重新检查接入');
});
