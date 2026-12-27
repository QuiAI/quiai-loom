import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { setImmediate } from 'node:timers/promises';
import { ShadowToolchainDaemon } from '../src/daemon/daemon.js';
import { IpcClient } from '../src/ipc/client.js';
import { saveConfiguredSource } from '../src/tools/sources-registry.js';
import { LanhuScheduler, scheduleKey } from '../src/tools/lanhu-schedule.js';
import { manageCatalog, scheduledCatalog } from '../src/tools/lanhu-catalog.js';
import { getLanhuCatalogState, saveLanhuCatalog } from '../src/tools/lanhu-policy.js';

const source = { alias: 'spec', url: 'https://example.invalid/prototype' };
const key = scheduleKey(source);
const ten = { enabled: true, minutes: 10 };
const interval = 600_000;

test('desktop catalog IPC advertises schedule support and round-trips the 30 minute preset', async t => {
  const original = process.env.QUITEER_DESKTOP_MANAGED;
  process.env.QUITEER_DESKTOP_MANAGED = '1';
  t.after(() => {
    if (original === undefined) delete process.env.QUITEER_DESKTOP_MANAGED;
    else process.env.QUITEER_DESKTOP_MANAGED = original;
  });
  const root = temp(t);
  const projectRoot = path.join(root, 'project');
  fs.mkdirSync(projectRoot);
  const daemon = new ShadowToolchainDaemon({ projectRoot, cacheBaseDir: path.join(root, 'cache'),
    enableWatcher: false, enableLint: false, enableTypecheck: false });
  t.after(() => daemon.stop());
  await daemon.start();
  saveConfiguredSource(daemon.workspace, { ...source, kind: 'lanhu', label: '原型', releaseVersion: 'v1' });
  const ipc = new IpcClient(daemon.workspace.paths.socketPath);
  const health = await ipc.call<{ lanhuCatalogActions: string[] }>('health', {});
  assert.ok(health.lanhuCatalogActions.includes('schedule'));
  const save = (minutes: number) => ipc.call('lanhu_catalog', {
    alias: source.alias, action: 'schedule', schedule: { enabled: true, minutes },
  });
  await save(30);
  await assert.rejects(save(9), /最低 10/);
  const { schedule } = await ipc.call<{ schedule: typeof ten & { paused: boolean } }>('lanhu_catalog', { alias: source.alias, action: 'get' });
  assert.equal(schedule.enabled, true);
  assert.equal(schedule.minutes, 30);
  assert.equal(schedule.paused, false, 'desktop-managed daemons must arm enabled schedules');
});

function temp(t: TestContext) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'loom-schedules-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  t.mock.method(os, 'homedir', () => root);
  return root;
}

test('off by default, strict minimum, source isolation and restart with persisted deadline', async t => {
  const dir = temp(t);
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 1000 });
  const calls: string[] = [];
  const run = async (id: string) => { calls.push(id); return '已同步'; };
  const first = new LanhuScheduler(dir, run);
  first.setActive(true);
  assert.equal(first.status(key).enabled, false);
  for (const minutes of [0, 9, -1, 9.99, 10.01, NaN, Infinity, '10', null]) {
    assert.throws(() => first.configure(key, { enabled: true, minutes }), /最低 10/);
  }
  assert.deepEqual(fs.readdirSync(dir), []);
  const saved = first.configure(key, ten);
  assert.equal(saved.nextRunAt, 1000 + interval);
  assert.equal(first.status(scheduleKey({ ...source, url: source.url + '/new' })).enabled, false);
  first.setActive(false);
  t.mock.timers.tick(interval - 1);
  const restored = new LanhuScheduler(dir, run);
  restored.setActive(true);
  assert.equal(restored.status(key).nextRunAt, saved.nextRunAt);
  assert.deepEqual(calls, []);
  t.mock.timers.tick(1);
  await setImmediate();
  assert.deepEqual(calls, [key]);
  assert.equal(restored.status(key).lastSyncAt, Date.now());
  restored.configure(key, { ...ten, enabled: false });
  t.mock.timers.tick(interval * 3);
  assert.deepEqual(calls, [key]);
  assert.equal(new LanhuScheduler(dir, run).status(key).enabled, false);
});

test('pending pulls cannot overlap or rearm after suspension, disable or shutdown', async t => {
  const dir = temp(t);
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 1000 });
  let finish!: () => void;
  let calls = 0;
  const scheduler = new LanhuScheduler(dir, async () => {
    calls++;
    await new Promise<void>(resolve => { finish = resolve; });
    return '已同步';
  });
  scheduler.setActive(true);
  scheduler.configure(key, ten);
  t.mock.timers.tick(interval);
  assert.equal(scheduler.status(key).running, true);
  t.mock.timers.tick(interval * 4);
  assert.equal(calls, 1);
  scheduler.setActive(false);
  finish();
  await setImmediate();
  t.mock.timers.tick(interval);
  assert.equal(calls, 1);
  scheduler.setActive(true);
  t.mock.timers.tick(1);
  assert.equal(calls, 2);
  scheduler.configure(key, { ...ten, enabled: false });
  finish();
  await setImmediate();
  t.mock.timers.tick(interval);
  assert.equal(calls, 2);
  assert.equal(scheduler.status(key).enabled, false);
});

test('authentication and offline failures use sanitized status and persistent backoff', async t => {
  const dir = temp(t);
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 1000 });
  let count = 0;
  const scheduler = new LanhuScheduler(dir, async () => {
    if (++count === 1) throw new Error('登录失效 private');
    if (count === 2) throw new Error('net::ERR_INTERNET_DISCONNECTED private');
    return '已同步';
  });
  scheduler.setActive(true);
  scheduler.configure(key, ten);
  t.mock.timers.tick(interval);
  await setImmediate();
  assert.match(scheduler.status(key).message!, /登录/);
  t.mock.timers.tick(interval);
  await setImmediate();
  const state = scheduler.status(key);
  assert.match(state.message!, /网络/);
  assert.doesNotMatch(state.message!, /private/);
  assert.equal(state.nextRunAt, Date.now() + interval * 2);
  t.mock.timers.tick(interval);
  assert.equal(count, 2);
  t.mock.timers.tick(interval);
  await setImmediate();
  assert.equal(scheduler.status(key).message, '已同步');
  scheduler.setActive(false);
});

test('manual and scheduled pulls share a lock and automated refresh preserves the selection', async t => {
  const root = temp(t);
  const pages = ['a', 'b'].map(title => ({ title, url: source.url + '/' + title }));
  saveLanhuCatalog(root, source.url, pages, [pages[1].url]);
  const fetched: string[] = [];
  const host: Parameters<typeof manageCatalog>[3] = {
    run: async (_name, fn) => fn({ signal: new AbortController().signal, config: {}, cachePath: root }),
    sync: async () => pages,
    fetch: async (_ctx, targets, started) => {
      started();
      fetched.push(...targets.map(p => p.title));
      return targets.map(p => ({ ...p, body: 'OK' }));
    },
  };
  const auto = () => scheduledCatalog(root, source.url, host, () => true);
  const manual = () => manageCatalog(root, source.url, { alias: source.alias, action: 'sync' }, host);
  const pending = auto();
  await assert.rejects(manual(), /正在进行/);
  await assert.rejects(auto(), /正在进行/);
  await pending;
  assert.deepEqual(fetched, ['b']);
  assert.deepEqual(getLanhuCatalogState(root, source.url).catalog?.selectedUrls, [pages[1].url]);
  const other = source.url + '-other';
  const syncing = manageCatalog(root, other, { alias: 'other', action: 'sync' }, host);
  await assert.rejects(scheduledCatalog(root, other, host, () => true), /正在进行/);
  await syncing;
});

test('wall clock wake runs a single overdue pull and long work does not shift the next slot', async t => {
  const dir = temp(t);
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 1000 });
  let count = 0;
  let finish!: () => void;
  const scheduler = new LanhuScheduler(dir, async () => {
    count++;
    await new Promise<void>(resolve => { finish = resolve; });
    return '已同步';
  });
  scheduler.setActive(true);
  scheduler.configure(key, ten);
  t.mock.timers.setTime(1000 + 5 * interval);
  t.mock.timers.tick(30_000);
  assert.equal(count, 1);
  const started = Date.now();
  assert.equal(scheduler.status(key).lastAttemptAt, started);
  t.mock.timers.tick(105_000);
  finish();
  await setImmediate();
  assert.equal(scheduler.status(key).nextRunAt, started + interval);
  assert.equal(scheduler.status(key).lastSyncAt, Date.now());
  scheduler.setActive(false);
});

test('scheduled refresh respects the saved page cooldown and restarts only once after downtime', async t => {
  const dir = temp(t);
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 1000 });
  const first = new LanhuScheduler(dir, async () => 'unreachable');
  first.configure(key, ten);
  t.mock.timers.tick(5 * interval);
  let calls = 0;
  const nextPullAt = Date.now() + interval + 42_000;
  const restored = new LanhuScheduler(dir, async () => {
    calls++;
    return { message: '已同步', nextPullAt };
  });
  restored.setActive(true);
  t.mock.timers.tick(1);
  await setImmediate();
  assert.equal(calls, 1);
  assert.equal(restored.status(key).nextRunAt, nextPullAt);
  t.mock.timers.tick(interval);
  assert.equal(calls, 1);
  restored.setActive(false);
});
