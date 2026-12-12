import { PLUGIN_SECRET_MASK, type LoomPluginManifest, type PluginListItem, type PluginRuntimeState } from '@shadow/protocol';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { effectScope, ref } from 'vue';
import { usePluginMarketplace } from '../composables/usePluginMarketplace';
import { useRoleOnboarding } from '../composables/useRoleOnboarding';
import { usePresetChoice } from '../composables/usePresetChoice';
import { marketProblem } from '../components/plugins/pluginHealth';
import { ROLE_PRESETS } from '../modules/pluginCatalogMeta';
import {
  historyPluginDisabled, inputType, installChecks, lanhuLocalOnly, lanhuStorageError, marketState, matchMarketPlugin,
  pluginSurfaces, runtimeAction, workspacePageTabs,
} from '../modules/pluginMarketplace';
import { createPluginMarketplaceApi, type MarketplaceSnapshot } from '../services/pluginMarketplaceApi';

import fs from 'node:fs';
import { createMarketplaceMock } from '../services/pluginMarketplaceMock';

function previewApi() {
  const descriptors = ['modules/plugins', 'plugins'].flatMap(dir => fs.readdirSync(dir)
    .map(name => dir + '/' + name + '/plugin.json').filter(file => fs.existsSync(file))
    .map(file => JSON.parse(fs.readFileSync(file, 'utf8'))));
  return createPluginMarketplaceApi(null, createMarketplaceMock(descriptors));
}
const root = 'C:/fixtures/workspace-a';

test('the catalog supports the L1, L2 and L3 interaction branches', async () => {
  const api = previewApi();
  const { snapshot } = await api.request(root, { action: 'snapshot' });
  const inline = snapshot.plugins.find(plugin => plugin.id === 'context7')!;
  const graphify = snapshot.plugins.find(plugin => plugin.id === 'graphify')!;
  const feishu = snapshot.plugins.find(plugin => plugin.id === 'quiteer-plugin-feishu-tables')!;
  assert.equal(feishu.name, '飞书');
  assert.ok(matchMarketPlugin(feishu, '飞书表格', 'all'));
  assert.deepEqual([inline, graphify, feishu].map(plugin => pluginSurfaces[plugin.uiSurface].actions),
    ['inline', 'details', 'workspace']);
  assert.equal(installChecks(inline).length, 0);
  assert.equal((await api.request(root, { action: 'details', pluginId: graphify.id })).details?.configSchema.length, 3);
});

test('catalog search combines names, category labels, command keywords and status filters', async () => {
  const { snapshot } = await previewApi().request(root, { action: 'snapshot' });
  const sentry = snapshot.plugins.find(entry => entry.id === 'sentry-observability')!;
  const graphify = snapshot.plugins.find(entry => entry.id === 'graphify')!;
  assert.ok(matchMarketPlugin(sentry, '  SENTRY-OBS  ', 'disabled'));
  assert.ok(matchMarketPlugin(sentry, '现场包', 'all'));
  assert.ok(matchMarketPlugin(sentry, '研发运维', 'disabled'));
  assert.ok(!matchMarketPlugin(sentry, 'Sentry', 'enabled'));
  assert.ok(!matchMarketPlugin(sentry, '', 'attention'));
  assert.ok(matchMarketPlugin(graphify, 'graph', 'attention'));
  assert.ok(!matchMarketPlugin(graphify, 'Sentry', 'attention'));
  const advisory = { ...graphify, status: 'idle', doctorStatus: 'warn' } as const;
  assert.equal(matchMarketPlugin(advisory, '', 'attention'), false);
  assert.equal(marketState(advisory).label, '已启用');
  assert.equal(marketProblem(advisory), undefined);
  const disabled = { ...sentry, enabled: false, doctorStatus: 'fail' } as const;
  assert.equal(marketState(disabled).label, '已停用');
  assert.equal(marketProblem(disabled), undefined);
  assert.equal(matchMarketPlugin(disabled, '', 'attention'), false);
  assert.ok(matchMarketPlugin({ ...disabled, enabled: true, status: 'idle' }, '', 'attention'));
  assert.ok(!matchMarketPlugin({ ...graphify, recommended: false }, '', 'recommended'));
});

test('Lanhu storage failures remain visible when disabled and carry the original migration warning', async () => {
  const { snapshot } = await previewApi().request(root, { action: 'snapshot' });
  const lanhu = snapshot.plugins.find(entry => entry.id === 'lanhu-design')!;
  const message = '旧目录和插件缓存同时存在。两份数据均已保留，请先核对再迁移。';
  const lastError = { code: 'PLUGIN_STORAGE_ERROR', message, incomplete: true } as const;
  const disabled = { ...lanhu, enabled: false, status: 'disabled', lastError } as const;
  assert.equal(lanhuStorageError(disabled)?.message, message);
  assert.ok(matchMarketPlugin(disabled, '蓝湖', 'attention'));
  assert.equal(marketState({ ...lanhu, status: 'degraded', lastError }).detail, message);
  assert.equal(lanhuStorageError({ ...lanhu, id: 'unrelated', lastError }), undefined);
  assert.equal(lanhuStorageError({ ...lanhu, lastError: { ...lastError, code: 'PLUGIN_TIMEOUT' } }), undefined);
  assert.ok(!marketState(lanhu).attention);
});

test('a restored Lanhu circuit still opens local previews without claiming sync is available', async () => {
  const { pluginPaletteCommands } = await import('../modules/pluginPaletteCommands');
  const { snapshot } = await previewApi().request(root, { action: 'snapshot' });
  const paused = { ...snapshot.plugins.find(entry => entry.id === 'lanhu-design')!, enabled: true,
    status: 'circuit_open', lastError: undefined } as const;
  assert.ok(lanhuLocalOnly(paused));
  assert.equal(marketState(paused).label, '同步已暂停');
  assert.equal(marketState(paused).attention, false);
  assert.match(marketProblem(paused)!, /仍可查看/);
  assert.deepEqual(pluginPaletteCommands([paused]).map(item => item.id), ['page:sources-lanhu']);
  assert.equal(runtimeAction(paused)?.action, 'recover');
  for (const blocked of [{ ...paused, enabled: false }, { ...paused, id: 'git-safety' },
    { ...paused, conflictNotice: 'conflict' },
    { ...paused, lastError: { code: 'PLUGIN_STORAGE_ERROR', incomplete: true, message: 'storage' } as const }]) {
    assert.equal(lanhuLocalOnly(blocked), false);
    assert.equal(pluginPaletteCommands([blocked])[0].id, 'detail:' + blocked.id);
  }
});

test('paused Lanhu only identifies retry when a timeout has matching call evidence', async () => {
  const { snapshot } = await previewApi().request(root, { action: 'snapshot' });
  const lanhu = snapshot.plugins.find(entry => entry.id === 'lanhu-design')!;
  const paused = { ...lanhu, status: 'circuit_open',
    lastError: { code: 'PLUGIN_TIMEOUT', message: 'Plugin invocation timed out.', incomplete: true },
  } as const;
  assert.doesNotMatch(marketProblem(paused)!, /重试失败页/);
  const retry = { ...paused, lastTimeout: { tool: 'catalog:retry-failed', durationMs: 30006 } };
  assert.match(marketProblem(retry)!, /重试失败页.*30 秒/);
  assert.equal(marketProblem({ ...retry, enabled: false }), undefined);
  assert.doesNotMatch(marketProblem({ ...retry, id: 'context7' })!, /重试失败页/);
});

test('a closed market cannot send writes to a stale scope or fall back to global', async t => {
  const api = previewApi();
  const request = t.mock.method(api, 'request');
  const targetRoot = ref<string>();
  const scope = effectScope();
  t.after(() => scope.stop());
  const market = scope.run(() => usePluginMarketplace(() => targetRoot.value, api))!;
  assert.equal(request.mock.calls.length, 0);
  targetRoot.value = 'other';
  targetRoot.value = undefined;
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(market.result.value, null);
  await market.run({ action: 'set-enabled', pluginId: 'context7', enabled: true });
  assert.deepEqual(request.mock.calls.map(c => c.arguments[0]), ['other']);
  targetRoot.value = '';
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(market.plugins.value.find(item => item.id === 'context7')?.toggleScope, 'global');
  const scoped = market.plugins.value.find(item => item.id === 'graphify')!;
  assert.equal(marketState(scoped).label, '仅限工作区');
  assert.equal(matchMarketPlugin(scoped, '', 'disabled'), false);
});

test('only enabled L3 plugins produce navigation entries, scoped to a workspace', async () => {
  const api = previewApi();
  const { snapshot } = await api.request(root, { action: 'snapshot' });
  assert.deepEqual(workspacePageTabs(snapshot.plugins), ['feishu-cli', 'sources-lanhu']);
  const disabled = await api.request(root, { action: 'set-enabled', pluginId: 'quiteer-plugin-feishu-tables', enabled: false });
  assert.deepEqual(workspacePageTabs(disabled.snapshot.plugins), ['sources-lanhu']);
  const another = await api.request('C:/fixtures/workspace-b', { action: 'snapshot' });
  assert.deepEqual(workspacePageTabs(another.snapshot.plugins), ['feishu-cli', 'sources-lanhu']);
  const enabled = await api.request(root, { action: 'set-enabled', pluginId: 'quiteer-plugin-feishu-tables', enabled: true });
  assert.deepEqual(workspacePageTabs(enabled.snapshot.plugins), ['feishu-cli', 'sources-lanhu']);
});

test('secret fields use a password input until explicitly revealed', () => {
  const field = { key: 'token', label: '令牌', type: 'string', secret: true } as const;
  assert.equal(inputType(field, false), 'password');
  assert.equal(inputType(field, true), 'text');
  assert.equal(inputType(field, false), 'password');
  assert.equal(inputType({ ...field, secret: false }, false), 'text');
});

test('disabled Graphify drops the stale timeout warning', async () => {
  const api = previewApi();
  const { snapshot } = await api.request(root, { action: 'set-enabled', pluginId: 'graphify', enabled: false });
  const graph = snapshot.plugins.find(plugin => plugin.id === 'graphify')!;
  assert.equal(graph.status, 'disabled');
  assert.equal(graph.statusDetail, undefined);
  assert.ok(!matchMarketPlugin(graph, '', 'attention'));
});

test('circuit recovery changes the available action and leaves a log record', async () => {
  const api = previewApi();
  const pluginId = 'graphify';
  const entry = (snapshot: MarketplaceSnapshot) => snapshot.plugins.find(plugin => plugin.id === pluginId)!;
  const { snapshot } = await api.request(root, { action: 'snapshot' });
  assert.equal(entry(snapshot).status, 'circuit_open');
  assert.equal(runtimeAction(entry(snapshot))?.action, 'recover');
  const recovered = await api.request(root, { action: 'recover', pluginId });
  assert.equal(entry(recovered.snapshot).status, 'idle');
  assert.equal(runtimeAction(entry(recovered.snapshot))?.action, 'restart');
  await assert.rejects(api.request(root, { action: 'recover', pluginId }), /当前状态/);
  const history = await api.request(root, { action: 'logs', pluginId });
  assert.match(history.logs![0].message, /已允许再次调用/);
});

test('global plugin view inherits switches without sharing details or enabling project-only actions', async t => {
  const api = previewApi();
  const project = ref('');
  const scope = effectScope();
  t.after(() => scope.stop());
  const market = scope.run(() => usePluginMarketplace(() => project.value, { ...api, native: true }))!;
  const switchWorkspace = async (path: string) => {
    project.value = path;
    await new Promise(resolve => setImmediate(resolve));
  };
  const pluginId = 'dbhub';
  const entry = () => market.plugins.value.find(plugin => plugin.id === pluginId)!;
  await switchWorkspace('');
  assert.equal(market.result.value?.snapshot.global, true);
  assert.equal(market.runtimePlugins.value.length, 8);
  assert.equal(await market.applyPreset(ROLE_PRESETS[0], false), false);
  await assert.rejects(api.request('', { action: 'set-enabled', pluginId: 'git-safety', enabled: true }), /工作区/);
  await market.run({ action: 'set-enabled', pluginId, enabled: true });
  await market.run({ action: 'save-config', pluginId, config: { connection: 'private' } });
  assert.equal(entry().toggleScope, 'global');
  await switchWorkspace(root);
  assert.equal(entry().toggleScope, 'inherited');
  assert.equal(entry().enabled, true);
  assert.equal((await market.run({ action: 'details', pluginId }))?.details?.config.connection, undefined);
  await market.run({ action: 'set-enabled', pluginId, enabled: false });
  await switchWorkspace('');
  assert.equal(entry().enabled, true);
  await switchWorkspace(root);
  assert.equal(entry().enabled, false);
  assert.equal(entry().toggleScope, 'override');
  await market.run({ action: 'inherit', pluginId });
  assert.equal(entry().enabled, true);
  assert.equal(entry().toggleScope, 'inherited');
});

test('a disconnected browser waits for CDP and Sentry access failures retain their own explanation', async () => {
  const { snapshot } = await previewApi().request('', { action: 'snapshot' });
  const web = snapshot.plugins.find(plugin => plugin.id === 'web-electron-verify')!;
  const disconnected = { ...web, enabled: true, doctor: [{ id: 'cdp', label: 'CDP', status: 'missing' as const }] };
  assert.equal(marketState(disconnected).attention, false);
  assert.equal(marketProblem(disconnected), undefined);
  assert.equal(marketState({ ...disconnected, doctor: [...disconnected.doctor,
    { id: 'backend', label: 'Backend', status: 'missing' }] }).label, '组件不可用');
  const sentry = snapshot.plugins.find(plugin => plugin.id === 'sentry-observability')!;
  const denied = { ...sentry, enabled: true, doctor: [{ id: 'issues', label: '异常读取权限', status: 'missing' as const, message: 'HTTP 403 · event:read' }] };
  assert.equal(marketState(denied).label, '异常读取失败');
  assert.equal(marketProblem(denied), 'HTTP 403 · event:read');
});

test('manual checks disable only confirmed missing items, not stale results, unavailable services or other scopes', async () => {
  const id = 'web-electron-verify';
  const manifest: LoomPluginManifest = JSON.parse(fs.readFileSync('modules/plugins/web-electron-verify/plugin.json', 'utf8'));
  const switches = new Map([['', true], [root, true]]);
  const writes: string[] = [];
  let missing = true;
  let syncFails = false;
  const api = createPluginMarketplaceApi(async (name, { projectRoot }) => {
    const enabled = switches.get(projectRoot);
    const state = () => ({
      id, status: switches.get(projectRoot) ? 'idle' : 'disabled', runtimeMode: manifest.runtimeMode,
      lastLatencyMs: 1, p50LatencyMs: 1, cachePath: '/outside', cacheBytes: 10,
    });
    if (name === 'plugin_list') return { ok: true, result: [{ manifest, enabled, recommended: false, matchedStacks: [],
      doctor: { status: 'fail', fail: 1, pass: 0, warn: 0 } }] };
    if (name === 'plugin_status') return { ok: true, result: {
      kpis: { total: 1, idle: 0, running: 0, degraded: 0, circuit_open: 0, disabled: 0, cacheBytes: 10 },
      plugins: [state()], recentInvocations: [],
    } };
    if (name === 'plugin_doctor') return { ok: false, code: 'PLUGIN_DOCTOR_FAILED', message: 'failed', incomplete: true,
      doctor: { id, status: 'fail', checks: missing
        ? [{ key: 'backend', label: 'Runtime', status: 'fail', missingRequired: 'component' }]
        : [{ key: 'cdp', label: 'CDP', status: 'fail' }, { key: 'optional', label: 'Optional', status: 'warn' }] } };
    if (name !== 'plugin_disable') throw new Error(name);
    writes.push(projectRoot);
    switches.set(projectRoot, false);
    return syncFails ? { ok: false, code: 'PLUGIN_CONFIG_INVALID', message: 'Harness 未同步', incomplete: true,
      toggle: { workspaceUpdated: true, enabled: false, harnessSync: 'failed' } } : { ok: true, result: state() };
  });
  await api.request('', { action: 'doctor', pluginId: id }); // background resource check
  await api.request('', { action: 'snapshot' });
  missing = false;
  await api.request('', { action: 'doctor', enabledOnly: true, disableMissing: true });
  assert.deepEqual(writes, []);
  missing = true;
  const batch = await api.request('', { action: 'doctor', enabledOnly: true, disableMissing: true });
  assert.deepEqual(batch.disabledMissing, [id]);
  assert.equal(batch.warning, undefined);
  assert.equal(batch.snapshot.plugins[0].enabled, false);
  assert.equal(switches.get(root), true);
  await api.request('', { action: 'doctor', pluginId: id, disableMissing: true });
  assert.deepEqual(writes, ['']);
  syncFails = true;
  const single = await api.request(root, { action: 'doctor', pluginId: id, disableMissing: true });
  assert.match(single.warning!, /Harness/);
  assert.deepEqual(single.disabledMissing, [id]);
  assert.equal(single.snapshot.plugins[0].enabled, false);
  assert.deepEqual(writes, ['', root]);
});

test('real v1 replies align plugin commands, runtime state, route and redacted config', async () => {
  const drawer: LoomPluginManifest = {
    manifestVersion: 1, id: 'checks', name: 'Checks', version: '1.0.0', description: 'Fixture',
    category: 'dev-diagnostics', tags: ['test'], recommendedForStacks: ['vue'], runtimeMode: 'external-cli',
    uiSurface: 'drawer', capabilities: [{ kind: 'mcp', name: 'checks_query' }],
    configSchema: [{ key: 'token', type: 'string', label: 'Token', secret: true }],
  };
  const feishu: LoomPluginManifest = {
    ...drawer, capabilities: [], id: 'quiteer-plugin-feishu-tables', name: '飞书表格汇聚', category: 'collaboration', uiSurface: 'workspace-page',
    workspaceRoute: { routeId: 'quiteer-plugin-feishu-tables', label: '飞书', icon: 'lucide:table-2' },
  };
  const list: PluginListItem[] = [
    { manifest: drawer, category: drawer.category, enabled: true, doctor: { status: 'fail', pass: 0, warn: 0, fail: 1 }, recommended: true, matchedStacks: ['vue'] },
    { manifest: feishu, category: feishu.category, enabled: true, doctor: null, recommended: false, matchedStacks: [] },
  ];
  const state: PluginRuntimeState = {
    id: drawer.id, status: 'circuit_open', runtimeMode: 'external-cli', lastLatencyMs: 80, p50LatencyMs: 41,
    cachePath: '/external/checks', cacheBytes: 512, consecutiveFailures: 3,
    lastError: { code: 'PLUGIN_TIMEOUT', message: 'Timed out.', incomplete: true },
  };
  const requests: [string, object][] = [];
  let stored = 'deliberately-unmasked-fixture';
  let syncConflict = false;
  const api = createPluginMarketplaceApi(async (name, args) => {
    requests.push([name, args]);
    switch (name) {
      case 'plugin_list': return { ok: true, result: list };
      case 'plugin_status': return { ok: true, result: {
        kpis: { total: 2, idle: 0, running: 1, degraded: 0, circuit_open: 1, disabled: 0, cacheBytes: 512 },
        plugins: [state, { ...state, id: feishu.id, status: list[1].enabled ? 'running' : 'disabled', cacheBytes: 0 }],
        recentInvocations: [{ timestamp: '2026-12-09T00:00:00Z', caller: 'cli', pluginId: drawer.id,
          toolName: 'checks_query', durationMs: 80, status: 'blocked', summary: 'Circuit open.' }],
      } };
      case 'plugin_doctor': return { ok: false, code: 'PLUGIN_DOCTOR_FAILED', message: 'Missing dependency.', incomplete: true,
        doctor: { id: drawer.id, status: 'fail', checks: [{ key: 'cli', label: 'CLI', status: 'fail',
          detail: 'Binary missing.', installCmd: 'install test-fixture' }] } };
      case 'plugin_enable':
      case 'plugin_disable':
      case 'plugin_inherit':
        list[1].enabled = name !== 'plugin_disable';
        list[1].toggleScope = name === 'plugin_inherit' ? 'inherited' : 'override';
        if (syncConflict) return {
          ok: false, code: 'PLUGIN_CONFIG_INVALID', message: '工作区已停用，Harness 同步失败', incomplete: true,
          toggle: { workspaceUpdated: true, enabled: false, harnessSync: 'failed' },
        };
        return { ok: true, result: { ...state, id: feishu.id, status: list[1].enabled ? 'idle' : 'disabled' } };
      case 'plugin_config_set':
        assert.deepEqual(args, { projectRoot: root, id: drawer.id, key: 'token', value: 'new-secret' });
        stored = PLUGIN_SECRET_MASK;
        return { ok: true, result: { id: drawer.id, values: { token: stored } } };
      case 'plugin_config_get': return { ok: true, result: { id: drawer.id, values: { token: stored } } };
      case 'plugin_cache_clear':
        state.cacheBytes = 0;
        return { ok: true, result: state };
      case 'plugin_recover':
      case 'plugin_restart':
        state.status = 'idle';
        return { ok: true, result: state };
      case 'plugin_logs': return { ok: true, result: [{ timestamp: '2026-12-09T00:00:00Z', level: 'info', message: 'Plugin circuit reset.' }] };
    }
  });

  const initial = await api.request(root, { action: 'snapshot' });
  assert.equal(initial.source, 'ipc');
  assert.equal(initial.snapshot.plugins.find(plugin => plugin.id === feishu.id)?.name, '飞书');
  assert.equal(feishu.name, '飞书表格汇聚');
  assert.equal(initial.snapshot.kpis?.circuit_open, 1);
  assert.deepEqual(initial.snapshot.stack, ['vue']);
  assert.equal(initial.snapshot.plugins[0].latestMs, 80);
  assert.equal(initial.snapshot.plugins[0].p50Ms, 41);
  assert.equal(initial.snapshot.plugins[0].statusDetail, 'Timed out.');
  assert.equal(initial.snapshot.calls[0].status, 'blocked');
  assert.equal(initial.snapshot.calls[0].tool, 'checks_query');
  assert.deepEqual(workspacePageTabs(initial.snapshot.plugins), ['feishu-cli']);
  list[0].enabled = false;
  state.status = 'degraded';
  state.lastError = { code: 'PLUGIN_STORAGE_ERROR', message: 'Cache unreadable', incomplete: true };
  for (let i = 0; i < 3; i++) {
    const snapshot = (await api.request(root, { action: 'snapshot' })).snapshot;
    assert.equal(snapshot.plugins[0].enabled, false);
    assert.equal(snapshot.plugins[0].lastError?.code, 'PLUGIN_STORAGE_ERROR');
  }
  list[0].enabled = true;
  const checked = await api.request(root, { action: 'doctor', pluginId: drawer.id });
  assert.match(checked.warning!, /PLUGIN_DOCTOR_FAILED/);
  assert.equal(installChecks(checked.snapshot.plugins[0])[0].installCommand, 'install test-fixture');
  syncConflict = true;
  const disabled = await api.request(root, { action: 'set-enabled', pluginId: feishu.id, enabled: false });
  assert.match(disabled.warning!, /PLUGIN_CONFIG_INVALID.*工作区已停用.*Harness/);
  syncConflict = false;
  assert.deepEqual(workspacePageTabs(disabled.snapshot.plugins), []);
  await api.request(root, { action: 'set-enabled', pluginId: feishu.id, enabled: true });
  const beforeDoctor = requests.length;
  await api.request('', { action: 'snapshot' });
  list[1].enabled = false;
  const rechecked = await api.request(root, { action: 'doctor', enabledOnly: true });
  assert.deepEqual(requests.slice(beforeDoctor).filter(([cmd]) => cmd === 'plugin_doctor').map(([, args]) => args),
    [{ projectRoot: root, id: drawer.id }]);
  assert.equal(installChecks(rechecked.snapshot.plugins[0]).length, 1);
  list[1].enabled = true;
  const details = (await api.request(root, { action: 'details', pluginId: drawer.id })).details!;
  assert.equal(details.config.token, PLUGIN_SECRET_MASK);
  assert.equal(details.cachePath, state.cachePath);
  assert.deepEqual(details.capabilities, ['mcp · checks_query']);
  assert.equal(details.aiTools, undefined);
  const saved = await api.request(root, { action: 'save-config', pluginId: drawer.id, config: { token: 'new-secret' } });
  assert.equal(saved.details?.config.token, PLUGIN_SECRET_MASK);
  await api.request(root, { action: 'clear-cache', pluginId: drawer.id });
  const recovered = await api.request(root, { action: 'recover', pluginId: drawer.id });
  assert.equal(recovered.snapshot.plugins[0].status, 'idle');
  await api.request(root, { action: 'restart', pluginId: drawer.id });
  const logs = await api.request(root, { action: 'logs', pluginId: drawer.id });
  assert.equal(logs.logs?.[0].message, 'Plugin circuit reset.');
  const inherited = await api.request(root, { action: 'inherit', pluginId: feishu.id });
  assert.equal(inherited.snapshot.plugins[1].toggleScope, 'inherited');
  const global = await api.request('', { action: 'snapshot' });
  assert.equal(global.snapshot.global, true);
  assert.deepEqual(requests.slice(-2), [['plugin_list', { projectRoot: '' }], ['plugin_status', { projectRoot: '' }]]);
  assert.deepEqual(requests.slice(0, 2), [['plugin_list', { projectRoot: root }], ['plugin_status', { projectRoot: root }]]);
  assert.ok(requests.some(([name, args]) => name === 'plugin_logs' && 'id' in args && args.id === drawer.id
    && 'tail' in args && args.tail === 100));
  assert.deepEqual(new Set(requests.map(([name]) => name)), new Set(['plugin_list', 'plugin_status', 'plugin_doctor',
    'plugin_enable', 'plugin_disable', 'plugin_config_get', 'plugin_config_set', 'plugin_cache_clear', 'plugin_logs',
    'plugin_restart', 'plugin_recover', 'plugin_inherit']));
});

test('missing Tauri commands, structured failures and malformed replies never become demo data', async () => {
  const nativeError = createPluginMarketplaceApi(async () => { throw new Error('Command plugin_list not found'); });
  await assert.rejects(nativeError.request(root, { action: 'snapshot' }), /not found/);
  const offline = createPluginMarketplaceApi(async () => ({
    ok: false, code: 'PLUGIN_RUNTIME_UNAVAILABLE', message: 'daemon disconnected', incomplete: true,
  }));
  await assert.rejects(offline.request(root, { action: 'snapshot' }), /PLUGIN_RUNTIME_UNAVAILABLE.*daemon disconnected/);
  const invalid = createPluginMarketplaceApi(async () => ({ ok: true, version: 1, snapshot: {} }));
  await assert.rejects(invalid.request(root, { action: 'snapshot' }), /插件协议 v1 不匹配/);
});

test('Sentry uses the backend category and is discoverable from development presets without a top tab', async () => {
  const { metaFor, ROLE_PRESETS } = await import('../modules/pluginCatalogMeta');
  const { pluginIssue } = await import('../modules/pluginMarketplace');
  const { snapshot } = await previewApi().request(root, { action: 'snapshot' });
  const sentry = snapshot.plugins.find(p => p.id === 'sentry-observability')!;
  assert.equal(sentry.category, 'dev-ops');
  assert.equal(metaFor(sentry.id)?.surface, 'detail-only');
  assert.match(metaFor(sentry.id)!.keywords!, /排障/);
  assert.deepEqual(ROLE_PRESETS.filter(p => p.plugins.includes(sentry.id)).map(p => p.id), ['frontend','backend-fullstack']);
  assert.equal(pluginIssue({ ...sentry, doctorStatus:'fail' })?.label, '依赖待配置');
  assert.equal(pluginIssue({ ...sentry, doctorStatus:'fail', status:'circuit_open' })?.label, '已暂停');
  assert.equal(pluginIssue({ ...sentry, status:'degraded' }), undefined);
  assert.equal(pluginIssue({ ...sentry, lastError: {
    code: 'PLUGIN_DOCTOR_FAILED', message: 'Missing configuration', incomplete: true,
  } })?.kind, 'doctor');
});

test('presets include only registered IDs and adopt newly available plugins', async () => {
  const { registeredPresetIds, ROLE_PRESETS } = await import('../modules/pluginCatalogMeta');
  const frontend = ROLE_PRESETS.find(preset => preset.id === 'frontend')!;
  const catalog = [{ id: 'ai-harness' }, { id: 'sentry-observability' }];
  assert.deepEqual(registeredPresetIds(frontend, catalog), ['ai-harness', 'sentry-observability']);
  assert.deepEqual(registeredPresetIds(frontend, [{ id: 'unrelated' }]), []);
  const expanded = [...catalog, { id: 'git-safety' }, { id: 'port-radar' }];
  assert.deepEqual(registeredPresetIds(frontend, expanded), ['port-radar', 'git-safety', 'ai-harness', 'sentry-observability']);
});

test('plugin name or ID selects navigation before disable, while an explicit disable remains available (#216)', async () => {
  const { pluginPaletteCommands } = await import('../modules/pluginPaletteCommands');
  const { snapshot } = await previewApi().request(root, { action: 'snapshot' });
  for (const [id, query, destination] of [
    ['sentry-observability', 'Sentry', 'detail:sentry-observability'],
    ['lanhu-design', '蓝湖原型', 'page:sources-lanhu'],
    ['quiteer-plugin-feishu-tables', '飞书', 'page:feishu-cli'],
  ]) {
    const plugin = snapshot.plugins.find(item => item.id === id)!;
    const commands = pluginPaletteCommands([{ ...plugin, enabled: true, status: 'idle' }]);
    const firstMatch = (term: string) => commands.find(command =>
      (command.label + ' ' + command.keywords).toLowerCase().includes(term.toLowerCase()))?.id;
    for (const term of [query, id]) {
      assert.equal(firstMatch(term), destination);
      assert.equal(firstMatch('禁用 ' + term), 'disable:' + id);
    }
  }
});

test('manifest conflicts use both directions, exclude disabled peers and preserve IPC conflict reasons', async () => {
  const { conflictNotice } = await import('../modules/pluginMarketplace');
  const target = { id: 'target', enabled: false };
  const peer = { id: 'peer', enabled: true, conflictsWith: ['target'] };
  assert.match(conflictNotice(target, [target, peer])!, /target.*peer.*conflictsWith/);
  assert.equal(conflictNotice(target, [target, { ...peer, enabled: false }]), undefined);
  assert.match(conflictNotice({ ...target, conflictsWith: ['peer'] }, [{ ...peer, conflictsWith: [] }])!, /peer/);
  const attempts: object[] = [];
  const api = createPluginMarketplaceApi(async (name, args) => {
    assert.equal(name, 'plugin_enable');
    attempts.push(args);
    return {
      ok: false, code: 'PLUGIN_CONFLICT', message: 'Conflict', incomplete: true,
      conflicts: [{ target: 'target', enabled: 'peer', reason: 'conflictsWith' }],
    };
  });
  const enable = { action: 'set-enabled', pluginId: 'target', enabled: true } as const;
  await assert.rejects(api.request(root, enable), /PLUGIN_CONFLICT.*target.*peer.*conflictsWith/);
  await assert.rejects(api.request(root, { ...enable, switchConflicts: true }), /PLUGIN_CONFLICT/);
  assert.deepEqual(attempts, [{ projectRoot: root, id: 'target' }, { projectRoot: root, id: 'target', switchConflicts: true }]);
});

test('history only marks disabled plugins for rows owned by the current workspace', async t => {
  const api = previewApi();
  const pluginId = 'lanhu-design';
  await api.request('A', { action: 'set-enabled', pluginId, enabled: false });
  const requests = t.mock.method(api, 'request');
  for (const current of ['A', 'B', 'A', 'B']) {
    const { snapshot } = await api.request(current, { action: 'snapshot' });
    const plugins = new Map(snapshot.plugins.map(plugin => [plugin.id, plugin]));
    assert.equal(historyPluginDisabled({ project: 'A', pluginId }, current, plugins), current === 'A');
    assert.equal(historyPluginDisabled({ project: 'B', pluginId }, current, plugins), false);
    assert.equal(historyPluginDisabled({ project: '', pluginId }, current, plugins), false);
  }
  assert.deepEqual(requests.mock.calls.map(call => call.arguments[1].action), Array(4).fill('snapshot'));
});

for (const action of ['overwrite', 'append', 'cancel', 'escape']) {
  test('onboarding previews removals and scopes writes to the selected workspace · ' + action, async t => {
    const api = previewApi();
    const project = ref('A');
    const scope = effectScope();
    t.after(() => scope.stop());
    const requests = t.mock.method(api, 'request');
    const market = scope.run(() => usePluginMarketplace(() => project.value, api))!;
    await new Promise(resolve => setImmediate(resolve));
    let applied: Promise<boolean> | undefined;
    const flow = scope.run(() => useRoleOnboarding(() => project.value, () => !market.busy.value,
      async (preset, append) => { applied = market.applyPreset(preset, append); await applied; }))!;
    const choice = usePresetChoice(() => market.plugins.value, flow.select);
    flow.open.value = true;
    choice.choose(ROLE_PRESETS[1]);
    assert.deepEqual(choice.closing.value.map(p => p.id).sort(), ['ai-harness', 'graphify']);
    const writes = () => requests.mock.calls.map(call => call.arguments).filter(([, op]) => op.action === 'set-enabled');
    assert.deepEqual(writes(), []);
    if (action === 'cancel') choice.cancel();
    else if (action === 'escape') flow.dismiss();
    else choice.confirm(action === 'append');
    await applied;
    project.value = 'B';
    await new Promise(resolve => setImmediate(resolve));
    assert.ok(writes().every(([root]) => root === 'A'));
    const changed = writes().map(([, op]) => op).filter(op => op.action === 'set-enabled');
    assert.deepEqual(changed.filter(op => !op.enabled).map(op => op.pluginId).sort(),
      action === 'overwrite' ? ['ai-harness', 'graphify'] : []);
    assert.deepEqual(changed.filter(op => op.enabled).map(op => op.pluginId).sort(),
      action === 'overwrite' || action === 'append' ? ['port-radar', 'web-electron-verify'] : []);
  });
}
