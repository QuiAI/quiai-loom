import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { parseLoomPluginManifest } from '@quiai/loom-protocol';
import type { LoomPluginManifest } from '@quiai/loom-protocol';
import { buildPluginGate, gateDirective, isKeywordPlugin } from '../src/plugins/gate.js';

const base = {
  manifestVersion: 1, id: 'lint-fixture', name: 'Lint Fixture', version: '1.0.0', description: 'Base gate',
  category: 'dev-diagnostics', tags: [], recommendedForStacks: [], runtimeMode: 'in-process', uiSurface: 'toggle',
  injection: { summary: '改动后运行 `{cli} --fresh` 校验。' },
} as const satisfies LoomPluginManifest;

const data = {
  ...base, id: 'data-fixture', name: 'Data Fixture',
  injection: { summary: '查数据走 `{cli} plugin run data-fixture`。', triggers: ['飞书', 'Schema'] },
} as const satisfies LoomPluginManifest;

const candidates = [{ manifest: parseLoomPluginManifest(base) }, { manifest: parseLoomPluginManifest(data) }];

test('session_start injects base gates only and keeps data sources on demand', () => {
  const started = buildPluginGate('session_start', candidates, { callerKey: 'codex', cli: 'shadow-check' });
  assert.equal(started.enabled, true);
  assert.deepEqual(started.activePlugins, ['lint-fixture']);
  assert.equal(started.note, 'session: 1 gates (lint-fixture)');
  assert.match(started.compactText, /Loom 工程底座门禁 · 已开启 1 项/);
  assert.match(started.compactText, /\[lint-fixture\] 改动后运行 `shadow-check --fresh` 校验。/);
  assert.doesNotMatch(started.compactText, /data-fixture/);

  // Antigravity/Gemini have no UserPromptSubmit hook, so they receive a compact data fallback line.
  for (const callerKey of ['antigravity', 'gemini']) {
    const fallback = buildPluginGate('session_start', candidates, { callerKey, cli: 'shadow-check' });
    assert.match(fallback.compactText, /\[按需数据源\] 已开启 data-fixture/);
  }
  const dataOnly = candidates.slice(1);
  assert.equal(buildPluginGate('session_start', dataOnly, { callerKey: 'codex', cli: 'shadow-check' }).enabled, false);
  assert.equal(buildPluginGate('session_start', dataOnly, { callerKey: 'antigravity', cli: 'shadow-check' }).enabled, true);
});

test('user_prompt matches declared manifest triggers case-insensitively', () => {
  const hit = buildPluginGate('user_prompt', candidates, { callerKey: 'codex', prompt: '帮我查一下这份 schema', cli: 'shadow-check' });
  assert.equal(hit.enabled, true);
  assert.deepEqual(hit.activePlugins, ['data-fixture']);
  assert.equal(hit.note, 'keyword: data-fixture');
  assert.match(hit.compactText, /Loom 数据源门禁命中 · data-fixture/);
  assert.match(hit.compactText, /`shadow-check plugin run data-fixture`/);

  const none = buildPluginGate('user_prompt', candidates, { callerKey: 'codex', prompt: '重构一下按钮样式', cli: 'shadow-check' });
  assert.deepEqual(none, { enabled: false, activePlugins: [], compactText: '' });
  assert.equal(buildPluginGate('user_prompt', candidates, { callerKey: 'codex', prompt: '  ', cli: 'shadow-check' }).enabled, false);
  assert.equal(isKeywordPlugin(parseLoomPluginManifest(data)), true);
  assert.equal(isKeywordPlugin(parseLoomPluginManifest(base)), false);
});

test('plugins without injection keep the generic manifest-driven fallback', () => {
  const legacy = parseLoomPluginManifest({
    ...base, id: 'legacy-fixture', name: 'Legacy Fixture', injection: undefined,
  });
  assert.equal(gateDirective(legacy, 'shadow-check'),
    'Legacy Fixture 插件门禁已开启；相关任务必须优先调用 `shadow-check plugin run legacy-fixture` 获取准确结果。');
  const gate = buildPluginGate('session_start', [{ manifest: legacy }], { callerKey: 'codex', cli: 'shadow-check' });
  assert.match(gate.compactText, /\[legacy-fixture\] Legacy Fixture 插件门禁已开启/);
});

test('manifest validation accepts injection and rejects malformed declarations', () => {
  assert.deepEqual(parseLoomPluginManifest(base).injection, base.injection);
  const triggers = Array.from({ length: 33 }, (_, index) => 'trigger-' + index);
  for (const injection of [
    { summary: '' },
    { summary: 'x'.repeat(513) },
    { summary: 'ok', triggers: [] },
    { summary: 'ok', triggers: ['飞书', '飞书'] },
    { summary: 'ok', triggers: [' 飞书 '] },
    { summary: 'ok', triggers: '飞书' },
    { summary: 'ok', triggers: ['x'.repeat(65)] },
    { summary: 'ok', triggers },
    { summary: 'ok', extra: true },
    { triggers: ['飞书'] },
    'summary-only',
  ]) {
    assert.throws(() => parseLoomPluginManifest({ ...base, injection }), { code: 'INVALID_PLUGIN_MANIFEST' });
  }
  assert.throws(() => parseLoomPluginManifest({ ...base, scope: 'shared' }), { code: 'INVALID_PLUGIN_MANIFEST' });
  assert.equal(parseLoomPluginManifest({ ...base, scope: 'global' }).scope, 'global');
  assert.equal(parseLoomPluginManifest(base).scope, undefined);
  assert.doesNotThrow(() => parseLoomPluginManifest({ ...base, injection: { summary: 'ok', triggers: ['飞书', 'schema'] } }));
});

test('every bundled plugin manifest declares injection metadata', () => {
  const pluginRoot = fileURLToPath(new URL('../../plugins/', import.meta.url));
  const manifests: LoomPluginManifest[] = [];
  for (const entry of fs.readdirSync(pluginRoot, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const raw = JSON.parse(fs.readFileSync(path.join(pluginRoot, entry.name, 'plugin.json'), 'utf8'));
    // Legacy source manifests keep market metadata nested until registration merges it.
    manifests.push(parseLoomPluginManifest(raw.market
      ? { ...raw.market, id: raw.id, name: raw.name, version: raw.version, description: raw.description }
      : raw));
  }
  const repoPlugins = fileURLToPath(new URL('../../../plugins/', import.meta.url));
  for (const id of ['git-safety', 'port-radar', 'sentry-observability']) {
    manifests.push(parseLoomPluginManifest(JSON.parse(fs.readFileSync(path.join(repoPlugins, id, 'plugin.json'), 'utf8'))));
  }
  assert.ok(manifests.length >= 13);
  for (const manifest of manifests) {
    assert.ok(manifest.injection?.summary, manifest.id + ' must declare injection.summary');
  }
  const keywordIds = manifests.filter(manifest => isKeywordPlugin(manifest)).map(manifest => manifest.id).sort();
  assert.deepEqual(keywordIds, ['context7', 'dbhub', 'lanhu-design', 'quiteer-plugin-feishu-tables', 'sentry-observability']);
  const globalIds = manifests.filter(manifest => manifest.scope === 'global').map(manifest => manifest.id).sort();
  assert.deepEqual(globalIds, ['context7', 'dbhub', 'flutter-dart', 'lanhu-design', 'port-radar', 'quiteer-pilot',
    'quiteer-plugin-feishu-tables', 'sentry-observability', 'web-electron-verify']);
});
