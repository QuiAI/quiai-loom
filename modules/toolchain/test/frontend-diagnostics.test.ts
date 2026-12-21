import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import test, { type TestContext } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import type { PluginListItem, PluginStatusResult, TelemetrySnapshot } from '@quiai/loom-protocol';
import { createDiagnosticsWorkspace } from '../../plugins/frontend-diagnostics/src/index.js';
import { loadFrontendDiagnostics } from '../src/plugins/frontend-diagnostics-adapter.js';
import { ensureShadowOxlintConfig } from '../../plugins/frontend-diagnostics/src/oxlint-migrator.js';
import { OxlintEngine, parseOxlintJsonOutput } from '../../plugins/frontend-diagnostics/src/oxlint-engine.js';
import { ShadowToolchainDaemon } from '../src/daemon/daemon.js';
import { DiagnosticsStore } from '../src/diagnostics/store.js';
import { IpcClient } from '../src/ipc/client.js';
import { ShadowWorkspace } from '../src/workspace/shadow-workspace.js';

function fixture(t: TestContext) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'loom-frontend-'));
  const project = path.join(tmp, 'host');
  fs.mkdirSync(project);
  const cache = path.join(tmp, 'cache');
  // Windows can retain the checker process's working directory briefly after stop().
  t.after(() => fs.promises.rm(tmp, { recursive: true, force: true, maxRetries: 5 }));
  return { project, cache };
}

function report(files: string[]) {
  return {
    stdout: JSON.stringify({
      diagnostics: files.map(filename => ({ filename, message: 'Unexpected debugger', severity: 'error', code: 'no-debugger' })),
    }),
    stderr: '',
  };
}

test('only the background workspace scan gets a longer deadline with bounded parallelism', async t => {
  const { project, cache } = fixture(t);
  const calls: [boolean, number][] = [];
  const engine = new OxlintEngine(new ShadowWorkspace(project, cache), new DiagnosticsStore(project), {
    binaryPath: 'controlled-oxlint',
    run: async (_bin, args, _cwd, _signal, timeoutMs) => {
      calls.push([args.includes('--threads=2'), timeoutMs]);
      return report([]);
    },
  });
  engine.start();
  try {
    await engine.lintFiles(undefined, true);
    await engine.lintFiles();
    await engine.lintFiles(['entry.ts']);
    assert.deepEqual(calls, [[true, 120_000], [false, 30_000], [false, 30_000]]);
  } finally { engine.stop(); }
});

for (const { title, oldFull, newFile, expected } of [
  { title: 'keeps a newly introduced error', oldFull: [], newFile: ['entry.ts'], expected: ['entry.ts'] },
  { title: 'does not resurrect a removed error', oldFull: ['entry.ts'], newFile: [], expected: [] },
  { title: 'applies non-overlapping files from the full report', oldFull: ['entry.ts', 'other.ts'], newFile: [], expected: ['other.ts'] },
]) {
  test(`#205 late full Oxlint run ${title}`, async t => {
    const { project, cache } = fixture(t);
    const workspace = new ShadowWorkspace(project, cache);
    const store = new DiagnosticsStore(project);
    const scans: Array<(output: ReturnType<typeof report>) => void> = [];
    const engine = new OxlintEngine(workspace, store, {
      binaryPath: 'controlled-oxlint',
      run: () => new Promise(resolve => scans.push(resolve)),
    });
    engine.start();
    t.after(() => engine.stop());

    store.replaceSourceDiagnostics('oxlint', parseOxlintJsonOutput(report(oldFull).stdout, project));
    const full = engine.lintFiles();
    const file = engine.lintFiles([path.join(project, 'entry.ts')]);
    assert.equal(scans.length, 2);
    scans[1](report(newFile));
    assert.equal((await file).lintFailure, undefined);
    assert.deepEqual(store.query({ files: ['entry.ts'] }).map(item => item.file), newFile);
    scans[0](report(oldFull));
    assert.equal((await full).lintFailure, undefined);
    assert.deepEqual(store.query().map(item => item.file), expected);
    assert.equal(engine.getState().status, 'ready');
  });
}

test('frontend plugin recommends a detected project, switches real IPC diagnostics and isolates cache', async t => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'loom-frontend-home-'));
  t.mock.method(os, 'homedir', () => home);
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const { project, cache } = fixture(t);
  const execGit = (...args: string[]) => execFileSync('git', ['-C', project, ...args], { encoding: 'utf8' });
  fs.writeFileSync(path.join(project, 'package.json'), '{"name":"qa-frontend","private":true}');
  fs.writeFileSync(path.join(project, 'entry.ts'), 'debugger;\n');
  fs.writeFileSync(path.join(project, '.oxlintrc.json'), '{"rules":{"no-debugger":"error"}}');
  execGit('init', '-q');
  execGit('add', '.');
  execGit('-c', 'user.name=QA', '-c', 'user.email=qa@example.invalid', 'commit', '-qm', 'fixture');

  const daemon = new ShadowToolchainDaemon({ projectRoot: project, cacheBaseDir: cache, enableTypecheck: false });
  try {
    await daemon.start();
    const ipc = new IpcClient(daemon.workspace.paths.socketPath);
    type Reply<T> = { ok: true; result: T } | { ok: false; message: string };
    async function plugin<T>(command: string, fields: Record<string, unknown> = {}) {
      const reply = await ipc.call<Reply<T>>('plugin_command', { command: 'plugin_' + command, id: 'frontend-diagnostics', ...fields });
      assert.ok(reply.ok, !reply.ok ? reply.message : undefined);
      return reply.result;
    }
    const entry = (await plugin<PluginListItem[]>('list')).find(item => item.manifest.id === 'frontend-diagnostics');
    assert.equal(entry?.category, 'dev-diagnostics');
    assert.equal(entry?.recommended, true);
    assert.equal(entry?.enabled, true);
    const lintAndCheck = async () => {
      assert.equal((await ipc.triggerLint({ files: ['entry.ts'] })).lintFailure, undefined);
      const result = await ipc.getDiagnostics({ files: ['entry.ts'], sources: ['oxlint'], fresh: true });
      assert.equal(result.lintFailure, undefined);
      assert.equal(result.diagnostics.length, 1);
      assert.match(result.diagnostics[0].code, /no-debugger/);
    };

    await lintAndCheck();
    const removed = path.join(project, 'removed.ts');
    // Drive the same callback as chokidar without waiting for filesystem events.
    const frontend = daemon['frontendDiagnostics']!;
    const scheduled = t.mock.method(frontend['lint'], 'scheduleIncrementalLint');
    daemon['handleRemovedFile'](removed);
    assert.equal(scheduled.mock.callCount(), 0);
    scheduled.mock.restore();
    const simultaneous = await Promise.all([ipc.triggerLint({ files: ['entry.ts'] }), ipc.triggerLint({ files: ['entry.ts'] })]);
    for (const result of simultaneous) assert.equal(result.lintFailure, undefined);
    await ipc.call('get_project_context');
    const last = (await ipc.call<TelemetrySnapshot>('get_telemetry')).recentEvents[0];
    assert.equal(last.status, 'ok');
    assert.equal(last.errorCount, 0);
    assert.ok(!('estimatedTokensSaved' in last));
    assert.equal((await ipc.triggerLint({})).lintFailure, undefined);
    const doctor = await plugin<{ checks: { key: string; status: string }[] }>('doctor');
    assert.ok(doctor.checks.some(check => check.key === 'lint' && check.status === 'pass'));
    const running = (await plugin<PluginStatusResult>('status')).plugins.find(item => item.id === 'frontend-diagnostics');
    assert.equal(running?.cachePath, path.join(daemon.workspace.paths.rootDir, 'plugins', 'frontend-diagnostics'));
    assert.equal(fs.existsSync(path.join(running.cachePath, '.oxlintrc.json')), false);

    await plugin('disable');
    assert.equal((await ipc.health()).engines.lint.status, 'disabled');
    assert.ok((await ipc.triggerLint({ files: ['entry.ts'] })).lintFailure);
    const disabled = await ipc.getDiagnostics({ files: ['entry.ts'], fresh: true });
    assert.ok(disabled.lintFailure);
    assert.equal(disabled.diagnostics.length, 0);
    await plugin('cache_clear');
    assert.equal(fs.existsSync(path.join(running.cachePath, '.oxlintrc.json')), false);

    const enabled = await plugin<{ doctor: { checks: { key: string; status: string; detail?: string }[] } }>('enable');
    // The initial scan may still be running, but the previous disabled engine must never be reported.
    const lint = enabled.doctor.checks.find(check => check.key === 'lint');
    assert.ok(lint?.status === 'pass' || (lint?.status === 'warn' && lint.detail === 'running'),
      JSON.stringify(enabled.doctor));
    await plugin('disable');
    assert.equal((await ipc.health()).engines.lint.status, 'disabled');
    await plugin('enable');
    await plugin('recover');
    await lintAndCheck();
    const logs = await plugin<{ message: string }[]>('logs');
    assert.ok(logs.some(entry => entry.message === 'Plugin disabled.'));
    assert.ok(logs.some(entry => entry.message === 'Plugin circuit reset.'));
    assert.equal(execGit('status', '--porcelain', '--untracked-files=all', '--ignored'), '');
  } finally {
    await daemon.stop();
  }
});

test('non-frontend repositories are not recommended and do not start diagnostic engines', async t => {
  const { project, cache } = fixture(t);
  fs.writeFileSync(path.join(project, 'Cargo.toml'), '[workspace]\n');
  fs.mkdirSync(path.join(project, 'node_modules'));
  fs.writeFileSync(path.join(project, 'node_modules', 'package.json'), '{}');
  const daemon = new ShadowToolchainDaemon({ projectRoot: project, cacheBaseDir: cache });
  try {
    await daemon.start();
    const ipc = new IpcClient(daemon.workspace.paths.socketPath);
    const reply = await ipc.call<{ ok: boolean; result: PluginListItem[] }>('plugin_command', { command: 'plugin_list' });
    assert.ok(reply.ok);
    const entry = reply.result.find(item => item.manifest.id === 'frontend-diagnostics');
    assert.deepEqual([entry?.enabled, entry?.recommended, entry?.matchedStacks], [false, false, []]);
    assert.deepEqual(Object.values((await ipc.health()).engines).map(engine => engine.status), ['disabled', 'disabled']);
  } finally {
    await daemon.stop();
  }
});

test('flat config migration loads the host plugin alias and ignores only disabled plugin namespaces', async t => {
  const { project, cache } = fixture(t);
  fs.mkdirSync(cache);
  const source = path.join(project, 'eslint.config.mjs');
  fs.writeFileSync(source, [
    'const probe = { rules: { check: { meta: { schema: [] }, create(ctx) {',
    '  return { Program(node) { ctx.report({ node, message: "rule from the host plugin" }); } };',
    '} } } };',
    'export default [{ plugins: { localprobe: probe }, rules: { "localprobe/check": "error" } },',
    '{ files: ["**/*.js"], rules: { "@babel/no-invalid-this": "off", "flowtype/no-types-missing-file-annotation": 0 } },',
    '{ files: ["**/skip.js"], rules: { "localprobe/check": "off" } }];',
  ].join('\n'));
  fs.writeFileSync(path.join(project, 'entry.js'), 'export const x = 1;');
  fs.writeFileSync(path.join(project, 'skip.js'), 'export const y = 2;');
  const workspace = createDiagnosticsWorkspace(project, cache);
  // Emulate the previous content-only cache to ensure an upgrade repairs it.
  const { createHash } = await import('node:crypto');
  fs.writeFileSync(path.join(cache, '.oxlintrc.source.hash'), createHash('sha256').update(fs.readFileSync(source)).digest('hex').slice(0, 16));
  fs.writeFileSync(workspace.paths.oxlintConfigPath, '{"jsPlugins":["eslint-plugin-stale"]}');
  const migrated = await ensureShadowOxlintConfig(workspace);
  assert.equal(migrated.mode, 'migrated', migrated.warning);
  assert.equal((await ensureShadowOxlintConfig(workspace)).mode, 'cached');
  const store = new DiagnosticsStore(project);
  const engine = new OxlintEngine(workspace, store);
  engine.start(migrated.configPath);
  try {
    const result = await engine.lintFiles(['entry.js', 'skip.js']);
    assert.equal(result.lintFailure, undefined);
    const reported = store.query({ sources: ['oxlint'] }).filter(d => d.message.includes('rule from the host plugin'));
    assert.deepEqual(reported.map(d => path.basename(d.file)), ['entry.js']);
    assert.deepEqual(fs.readdirSync(project).toSorted(), ['entry.js', 'eslint.config.mjs', 'skip.js']);
  } finally { engine.stop(); }
});

test('flat config migration resolves renamed plugin rules through meta.name and preserves file overrides', async t => {
  const { project, cache } = fixture(t);
  fs.mkdirSync(cache);
  fs.writeFileSync(path.join(project, 'eslint.config.mjs'), [
    'function makePlugin(name) { return { meta: { name }, rules: { check: { meta: { schema: [] }, create(ctx) {',
    '  return { Program(node) { ctx.report({ node, message: name }); } };',
    '} } } }; }',
    'const plain = makePlugin("eslint-plugin-actual");',
    'const scoped = makePlugin("@fixture/eslint-plugin-extra");',
    'export default [',
    '  { plugins: { custom: plain, another: scoped, repeatedAlias: scoped, short: makePlugin("@fixture/short") } },',
    '  { rules: { "custom/check": "error", "another/check": "error", "short/check": "warn" } },',
    '  { files: ["**/skip.js"], rules: { "custom/check": "off", "another/check": [0], "short/check": ["off"] } },',
    '];',
  ].join('\n'));
  fs.writeFileSync(path.join(project, 'entry.js'), 'export const x = 1;');
  fs.writeFileSync(path.join(project, 'skip.js'), 'export const y = 2;');
  const workspace = createDiagnosticsWorkspace(project, cache);
  const migrated = await ensureShadowOxlintConfig(workspace);
  assert.equal(migrated.mode, 'migrated', migrated.warning);
  const store = new DiagnosticsStore(project);
  const engine = new OxlintEngine(workspace, store);
  engine.start(migrated.configPath);
  try {
    const result = await engine.lintFiles(['entry.js', 'skip.js']);
    assert.equal(result.lintFailure, undefined);
    const reported = store.query({ sources: ['oxlint'] });
    assert.deepEqual(reported.map(d => path.basename(d.file) + ':' + d.message).toSorted(),
      ['entry.js:@fixture/eslint-plugin-extra', 'entry.js:@fixture/short', 'entry.js:eslint-plugin-actual']);
  } finally { engine.stop(); }
});

test('invalid host lint configuration stays incomplete without tripping the circuit, and can be repaired', async t => {
  const { project, cache } = fixture(t);
  fs.writeFileSync(path.join(project, 'entry.ts'), 'debugger;');
  const config = path.join(project, '.oxlintrc.json');
  fs.writeFileSync(config, '{"jsPlugins":["eslint-plugin-loom-missing"],"rules":{"loom-missing/rule":"error"}}');
  const daemon = new ShadowToolchainDaemon({ projectRoot: project, cacheBaseDir: cache, enableTypecheck: false });
  try {
    await daemon.start();
    const ipc = new IpcClient(daemon.workspace.paths.socketPath);
    for (let i = 0; i < 3; i++) {
      assert.ok((await ipc.triggerLint({ files: ['entry.ts'] })).lintFailure);
    }
    const status = await ipc.call<{ result: PluginStatusResult }>('plugin_command', { command: 'plugin_status' });
    assert.equal(status.result.plugins.find(plugin => plugin.id === 'frontend-diagnostics')?.consecutiveFailures, 0);
    assert.ok((await ipc.getDiagnostics({ fresh: true, sources: ['oxlint'] })).lintFailure);
    fs.writeFileSync(config, '{"rules":{"no-debugger":"error"}}');
    const repaired = await ipc.getDiagnostics({ fresh: true, sources: ['oxlint'] });
    assert.equal(repaired.lintFailure, undefined);
    assert.equal(repaired.diagnostics.length, 1);
  } finally { await daemon.stop(); }
});

test('failed foreground lint trips the diagnostics circuit while the daemon stays available', async t => {
  const { project, cache } = fixture(t);
  fs.writeFileSync(path.join(project, 'entry.ts'), 'export const x = 1;');
  const daemon = new ShadowToolchainDaemon({
    projectRoot: project, cacheBaseDir: cache, oxlintBinary: path.join(project, 'missing-oxlint'),
    enableTypecheck: false, enableWatcher: false,
  });
  await daemon.start();
  try {
    const ipc = new IpcClient(daemon.workspace.paths.socketPath);
    for (let attempt = 0; attempt < 3; attempt++) {
      assert.ok((await ipc.triggerLint({ files: ['entry.ts'] })).lintFailure);
    }
    const status = await ipc.call<{ result: PluginStatusResult }>('plugin_command', { command: 'plugin_status' });
    assert.equal(status.result.plugins.find(plugin => plugin.id === 'frontend-diagnostics')?.status, 'circuit_open');
    assert.match((await ipc.health()).engines.lint.detail ?? '', /circuit is open|ENOENT|missing-oxlint/i);
  } finally {
    await daemon.stop();
  }
});

test('#228 project fresh checks inherited Oxlint rules even before watcher delivery', async t => {
  const { project, cache } = fixture(t);
  fs.mkdirSync(path.join(project, 'config'));
  fs.writeFileSync(path.join(project, 'entry.ts'), 'export const value = 1; debugger;');
  fs.writeFileSync(path.join(project, 'tsconfig.json'), '{"include":["entry.ts"]}');
  fs.writeFileSync(path.join(project, '.oxlintrc.json'), '{"extends":["./config/base.json"]}');
  const setRule = (value: string) => fs.writeFileSync(path.join(project, 'config/base.json'),
    JSON.stringify({ rules: { 'no-debugger': value } }));
  setRule('off');
  const daemon = new ShadowToolchainDaemon({
    projectRoot: project, cacheBaseDir: cache, enableWatcher: false,
    ts7Binary: path.join(project, 'missing'), vueTscBinary: createRequire(import.meta.url).resolve('typescript/lib/tsc.js'),
  });
  try {
    await daemon.start();
    const ipc = new IpcClient(daemon.workspace.paths.socketPath, { timeoutMs: 25_000 });
    const ready = async () => (await ipc.call<TelemetrySnapshot>('get_telemetry')).acceptanceReady;
    const initial = await ipc.getDiagnostics({ fresh: true });
    assert.equal(initial.summary.errorCount, 0);
    assert.equal(await ready(), true, initial.compactText);
    setRule('error');
    assert.equal(await ready(), false);
    const pending = await ipc.getDiagnostics({ fresh: true, freshTimeoutMs: 0 });
    assert.ok(pending.lintFailure);
    assert.doesNotMatch(pending.compactText, /OK: 0 diagnostics/);
    const changed = await ipc.getDiagnostics({ fresh: true });
    assert.equal(changed.lintFailure, undefined);
    assert.deepEqual(changed.diagnostics.map(d => [d.file, d.severity]), [['entry.ts', 'error']]);
    assert.match(changed.diagnostics[0].code, /no-debugger/);
    const { FrontendDiagnostics } = await loadFrontendDiagnostics();
    const freshness = t.mock.method(FrontendDiagnostics.prototype, 'getFreshness');
    assert.equal(await ready(), false);
    assert.equal(freshness.mock.callCount(), 0, 'an error already rules out acceptance without a project scan');
    setRule('off');
    const fixed = await ipc.getDiagnostics({ fresh: true, sources: ['oxlint'] });
    assert.equal(fixed.lintFailure, undefined);
    assert.equal(fixed.summary.errorCount, 0);
    assert.equal(await ready(), true);
    assert.ok(freshness.mock.callCount() >= 2, 'fresh and zero-error acceptance both require coverage checks');
    freshness.mock.restore();

    fs.writeFileSync(path.join(project, 'config/base.json'), '{"extends":["../.oxlintrc.json"]}');
    const invalid = await ipc.getDiagnostics({ fresh: true });
    assert.ok(invalid.lintFailure);
    assert.equal(await ready(), false);
    setRule('off');
    assert.equal((await ipc.getDiagnostics({ fresh: true })).lintFailure, undefined);
    assert.equal(await ready(), true);
  } finally {
    await daemon.stop();
  }
});

test('#228 watcher rescans a transitive JSONC dependency and follows a changed extends chain', async t => {
  const { project, cache } = fixture(t);
  fs.mkdirSync(path.join(project, 'config'));
  fs.writeFileSync(path.join(project, 'entry.ts'), 'debugger;');
  fs.writeFileSync(path.join(project, '.oxlintrc.jsonc'), '{ /* host */ "extends":["./config/base.json"] }');
  const base = path.join(project, 'config/base.json');
  const leaf = path.join(project, 'config/local.jsonc');
  fs.writeFileSync(base, '{"extends":["./local.jsonc"]}');
  fs.writeFileSync(leaf, '{"rules":{"no-debugger":"off"}}');
  const external = path.join(project, '../other.json');
  fs.writeFileSync(external, '{"rules":{"no-debugger":"off"}}');
  const daemon = new ShadowToolchainDaemon({ projectRoot: project, cacheBaseDir: cache, enableTypecheck: false });
  try {
    await daemon.start();
    const ipc = new IpcClient(daemon.workspace.paths.socketPath, { timeoutMs: 15_000 });
    const initial = await ipc.getDiagnostics({ fresh: true, sources: ['oxlint'] });
    assert.equal(initial.lintFailure, undefined);
    assert.deepEqual(initial.diagnostics, []);
    // Observe the watcher alone. A fresh request could itself trigger a rescan.
    const waitForErrors = async (expected: number) => {
      const deadline = Date.now() + 10_000;
      while (Date.now() < deadline) {
        if (daemon.getHealth().engines.lint.status === 'ready' && daemon.store.summarize().errorCount === expected) return;
        await delay(25);
      }
      assert.fail(JSON.stringify([daemon.getHealth().engines.lint, daemon.store.query()]));
    };
    fs.writeFileSync(leaf, '{ // inherited\n "rules":{"no-debugger":"error"}}');
    await waitForErrors(1);
    fs.writeFileSync(base, '{"extends":["../../other.json"]}');
    await waitForErrors(0);
    fs.writeFileSync(external, '{"rules":{"no-debugger":"error"}}');
    await waitForErrors(1);
  } finally {
    await daemon.stop();
  }
});

for (const name of ['.oxlintrc.jsonc', '.oxlintrc.json']) {
  test(`#186 #187 ${name} applies host-relative overrides with JSON taking priority`, async t => {
    const { project, cache } = fixture(t);
    fs.mkdirSync(path.join(project, 'src/pages'), { recursive: true });
    for (const file of ['src/pages/view.ts', 'src/other.ts']) fs.writeFileSync(path.join(project, file), 'debugger;');
    fs.writeFileSync(path.join(project, '.oxlintrc.jsonc'), '{"rules":{"no-debugger":"off"}}');
    const config = `{
      // only page components
      "rules": {"no-debugger":"off"},
      "overrides": [{"files":["src/pages/**"],"rules":{"no-debugger":"error"}}]
    }`;
    fs.writeFileSync(path.join(project, name), config);
    const daemon = new ShadowToolchainDaemon({ projectRoot: project, cacheBaseDir: cache, enableTypecheck: false });
    try {
      await daemon.start();
      const ipc = new IpcClient(daemon.workspace.paths.socketPath);
      const result = await ipc.getDiagnostics({ fresh: true, sources: ['oxlint'] });
      assert.equal(result.lintFailure, undefined);
      assert.deepEqual(result.diagnostics.map(d => [d.file, d.severity]), [['src/pages/view.ts', 'error']]);
      assert.equal(fs.readFileSync(path.join(project, name), 'utf8'), config);
      fs.writeFileSync(path.join(project, '.oxlintrc.json'), '{"rules":{"no-debugger":"off"}}');
      const updated = await ipc.getDiagnostics({ fresh: true, sources: ['oxlint'] });
      assert.equal(updated.lintFailure, undefined);
      assert.deepEqual(updated.diagnostics, []);
    } finally {
      await daemon.stop();
    }
  });
}
