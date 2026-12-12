import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test, type TestContext } from 'node:test';
import { PluginMarket } from '../src/plugins/market.js';
import { manageCatalog } from '../src/tools/lanhu-catalog.js';
import { LANHU_PLUGIN_ID, LanhuAuthError, getLanhuCatalogState, pullLanhuSelectedPages, readLanhuCachedPage, saveLanhuCatalog } from '../src/tools/lanhu-policy.js';
import { manageLanhuCatalog, pullConfiguredSource, saveConfiguredSource } from '../src/tools/sources-registry.js';
import { ShadowWorkspace } from '../src/workspace/shadow-workspace.js';

const alias = 'proto';
const address = 'https://example.invalid/prototype';
const page = { title: '首页', url: 'https://example.invalid/home.html' };

function fixture(t: TestContext) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'loom-lanhu-local-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  t.mock.method(os, 'homedir', () => root);
  const project = path.join(root, 'host');
  fs.mkdirSync(project);
  const workspace = new ShadowWorkspace(project, path.join(root, 'cache'));
  saveConfiguredSource(workspace, {
    alias, label: '蓝湖原型', kind: 'lanhu', pluginId: LANHU_PLUGIN_ID, url: address, releaseVersion: 'v1',
  });
  const createMarket = () => new PluginMarket(workspace, path.join(root, 'config'));
  return { workspace, projectDir: workspace.paths.rootDir, createMarket };
}

test('a restored Lanhu circuit blocks sync but leaves the local catalog, page and ordinary source query available', async t => {
  const { workspace, projectDir, createMarket } = fixture(t);
  const previous = createMarket();
  previous.prepareLanhuCache();
  saveLanhuCatalog(projectDir, address, [page], [page.url]);
  await pullLanhuSelectedPages(projectDir, address, [page.url], async () => [
    { ...page, at: 1234, body: '已保存的首页正文' },
  ]);
  for (let i = 0; i < 3; i++) {
    await assert.rejects(previous.runLanhu('catalog:sync', 'desktop', async () => {
      throw new Error('adapter crashed');
    }), { code: 'PLUGIN_CALL_FAILED' });
  }

  const market = createMarket();
  const execute = t.mock.method(market, 'runLanhu');
  assert.equal(market.runtime.state(LANHU_PLUGIN_ID).status, 'circuit_open');
  const result = await manageLanhuCatalog(workspace, { alias, action: 'get' }, market);
  assert.ok('catalog' in result && result.catalog);
  assert.ok('syncBlocked' in result && result.syncBlocked === 'circuit_open');
  assert.deepEqual(result.catalog.selectedUrls, [page.url]);
  assert.equal(result.catalog.pages[0].syncedAt, 1234);
  const detail = await manageLanhuCatalog(workspace, { alias, action: 'page', pageUrl: page.url }, market);
  assert.equal(detail.compactText, '已保存的首页正文');
  const source = await pullConfiguredSource(workspace, alias, '首页内容是什么？', {}, false, market);
  assert.match(source.compactText, /已保存的首页正文/);
  assert.equal(execute.mock.callCount(), 0);
  assert.equal(market.runtime.state(LANHU_PLUGIN_ID).consecutiveFailures, 3);

  const unexpected = t.mock.fn(async () => assert.fail('sync must not contact Lanhu while isolated'));
  await assert.rejects(manageCatalog(projectDir, address, { alias, action: 'sync' }, {
    run: (name, task) => market.runLanhu(name, 'desktop', task),
    sync: unexpected, fetch: unexpected,
  }), { code: 'PLUGIN_CIRCUIT_OPEN' });
  assert.equal(unexpected.mock.callCount(), 0);
  assert.equal(createMarket().runtime.state(LANHU_PLUGIN_ID).consecutiveFailures, 3);
});

test('missing Lanhu inputs, empty retry lists and expired sessions never accumulate plugin failures', async t => {
  const { projectDir, createMarket } = fixture(t);
  const market = createMarket();
  market.prepareLanhuCache();
  const fetch = t.mock.fn(async () => { throw new LanhuAuthError('请重新登录蓝湖'); });
  const run = (action: 'enqueue' | 'pull' | 'retry-failed' | 'refresh', selectedUrls: string[] = []) =>
    manageCatalog(projectDir, address, { alias, action, selectedUrls }, {
      run: (name, task) => market.runLanhu(name, 'desktop', task),
      sync: async () => assert.fail('unexpected catalog sync'), fetch,
    });
  await assert.rejects(run('pull'), /尚无蓝湖目录/);
  await assert.rejects(run('enqueue'), /尚无蓝湖目录/);
  await assert.rejects(run('retry-failed'), /尚无蓝湖目录/);
  saveLanhuCatalog(projectDir, address, [page]);
  await assert.rejects(run('enqueue'), /至少勾选/);
  await assert.rejects(run('retry-failed'), /没有可重新拉取/);
  assert.equal(fetch.mock.callCount(), 0);
  for (let i = 0; i < 3; i++) {
    await assert.rejects(run('refresh', [page.url]), /请重新登录蓝湖/);
  }
  assert.equal(fetch.mock.callCount(), 3);
  assert.equal(market.runtime.state(LANHU_PLUGIN_ID).status, 'idle');
  assert.equal(createMarket().runtime.state(LANHU_PLUGIN_ID).consecutiveFailures, 0);
});

test('Lanhu queues advance beyond five minutes but only genuine page progress renews an idle deadline', async t => {
  const { projectDir, createMarket } = fixture(t);
  const market = createMarket();
  market.prepareLanhuCache();
  const pages = Array.from({ length: 18 }, (_, i) => ({ title: 'P' + i, url: address + '/' + i }));
  const selectedUrls = pages.map(item => item.url);
  saveLanhuCatalog(projectDir, address, pages, selectedUrls);
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let operation!: Promise<unknown>;
  let stalled = true;
  const host: Parameters<typeof manageCatalog>[3] = {
    run(name, task, batchSize) {
      const result = market.runLanhu(name, 'desktop', task, batchSize);
      operation = result;
      return result;
    },
    sync: async () => assert.fail('unexpected catalog sync'),
    fetch: async (ctx, targets, started, onPage) => {
      started();
      if (stalled) {
        const first = { ...targets[0], body: '已保存' };
        onPage(first);
        t.mock.timers.tick(20_000);
        onPage(first);
        t.mock.timers.tick(10_001);
        assert.ok(ctx.signal.aborted);
        throw new Error('page.goto: Target page, context or browser has been closed');
      }
      for (const target of targets) {
        t.mock.timers.tick(20_000);
        ctx.signal.throwIfAborted();
        onPage({ ...target, body: '已重试' });
      }
      return [];
    },
  };
  await manageCatalog(projectDir, address, { alias, action: 'enqueue', selectedUrls }, host);
  await assert.rejects(operation, { code: 'PLUGIN_TIMEOUT' });
  await new Promise<void>(resolve => setImmediate(resolve));
  const interrupted = getLanhuCatalogState(projectDir, address);
  assert.equal(interrupted.queue?.running, false);
  assert.match(interrupted.queue?.lastError ?? '', /超时/);
  assert.equal(interrupted.catalog?.failedPages?.length, 17);
  assert.ok(interrupted.catalog?.failedPages?.every(item => item.reason?.includes('超时')));
  assert.equal(market.runtime.state(LANHU_PLUGIN_ID).consecutiveFailures, 0);
  const first = readLanhuCachedPage(projectDir, address, pages[0].url);
  assert.equal(first?.body, '已保存');

  stalled = false;
  await manageCatalog(projectDir, address, { alias, action: 'retry-failed' }, host);
  await operation;
  const after = getLanhuCatalogState(projectDir, address);
  assert.equal(after.catalog?.failedPages, undefined);
  assert.equal(after.catalog?.pages.filter(item => item.syncedAt).length, 18);
  assert.deepEqual(after.catalog?.selectedUrls, selectedUrls);
  assert.deepEqual(readLanhuCachedPage(projectDir, address, pages[0].url), first);
  assert.equal(market.runtime.state(LANHU_PLUGIN_ID).status, 'idle');
});

test('a single page cannot extend the batch forever by reporting progress', async t => {
  const { createMarket } = fixture(t);
  const market = createMarket();
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const pull = () => market.runLanhu('catalog:refresh', 'desktop', async ctx => {
    for (let i = 0; i < 5; i++) {
      t.mock.timers.tick(20_000);
      ctx.signal.throwIfAborted();
      ctx.reportProgress?.();
    }
  }, 1);
  for (let i = 0; i < 3; i++) {
    await assert.rejects(pull(), { code: 'PLUGIN_TIMEOUT' });
    await new Promise<void>(resolve => setImmediate(resolve));
  }
  assert.equal(market.runtime.state(LANHU_PLUGIN_ID).consecutiveFailures, 0);
  assert.ok(market.runtime.logs(LANHU_PLUGIN_ID).some(entry => entry.code === 'PLUGIN_TIMEOUT'));
});
