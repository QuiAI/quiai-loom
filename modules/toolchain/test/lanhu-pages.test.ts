import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { test, type TestContext } from 'node:test';
import { ShadowWorkspace } from '../src/workspace/shadow-workspace.js';
import { manageCatalog } from '../src/tools/lanhu-catalog.js';
import { sourceGroupsFile } from '../src/tools/global-sources.js';
import { catalogDirectory, previewImage } from '../src/tools/lanhu-pages.js';
import { lanhuStore, saveConfiguredSource } from '../src/tools/sources-registry.js';
import {
  clearLanhuCooldown, getLanhuCatalogState, lanhuSnapshots, pullLanhuSelectedPages,
  readLanhuCachedPage, readLanhuSnapshot, saveLanhuCatalog,
} from '../src/tools/lanhu-policy.js';

const address = 'https://lanhuapp.com/web/#/product?tid=team&pid=project&docId=doc&pageId=one';
const first = { title: '桌面端 / 首页', url: 'https://axure-file.lanhuapp.com/v1.html', playerUrl: address };
const next = { ...first, title: '桌面端 / 新首页', url: 'https://axure-file.lanhuapp.com/v2.html' };
const png = Buffer.from('89504e470d0a1a0a', 'hex');
const hash = (s: string) => createHash('sha256').update(s).digest('hex');

function temp(t: TestContext) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'loom-lanhu-pages-'));
  t.mock.method(os, 'homedir', () => root);
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  return root;
}

test('Harness populates the catalog, keeps a stable identity across renamed URLs and preserves selection', async t => {
  const root = temp(t);
  saveLanhuCatalog(root, address, [first], [first.url]);
  await readLanhuSnapshot(root, address, true, async (started, capture) => {
    started();
    capture({ pages: [first], page: { ...first, body: '第一版正文', screenshot: png } });
    return '当前正文';
  });
  const detail = readLanhuCachedPage(root, address, first.url)!;
  assert.equal(detail.origin, 'harness');
  assert.match(previewImage(detail.screenshotPath)!, /^data:image\/png/);
  const otherLink = address.replace('pageId=one', 'pageId=two');
  const { catalog } = saveLanhuCatalog(root, otherLink, [next]);
  assert.deepEqual(catalog.selectedUrls, [next.url]);
  assert.equal(catalog.pages[0].stale, true);
  assert.equal(readLanhuCachedPage(root, address, next.url)?.body, '第一版正文');
  assert.equal(getLanhuCatalogState(root, address.replace('team', 'another')).catalog, null);
  clearLanhuCooldown(address);
  await pullLanhuSelectedPages(root, address, [next.url], async () =>
    [{ ...next, at: Date.now(), body: '第二版正文' }], { skipCached: true });
  assert.equal(getLanhuCatalogState(root, address).catalog?.pages[0].stale, undefined);
  assert.equal(readLanhuCachedPage(root, address, next.url)?.body, '第二版正文');
  assert.equal(fs.existsSync(detail.screenshotPath!), true);
});

test('legacy snapshots and unique full paths recover without ambiguous matches or disk edits', t => {
  const root = temp(t);
  const dir = path.join(lanhuSnapshots(root), hash(address));
  fs.mkdirSync(path.join(dir, 'pages'), { recursive: true });
  const pages = [first, { ...next, playerUrl: undefined },
    { title: '相同', url: 'https://example.com/a' }, { title: '相同', url: 'https://example.com/b' }];
  fs.writeFileSync(path.join(dir, 'catalog.json'), JSON.stringify({ url: address, pages, updatedAt: 20 }));
  fs.writeFileSync(dir + '.json', JSON.stringify({ at: 40,
    text: ['蓝湖原型 · 当前可见正文', '', first.url, '', first.title, '来自快照', '', '可用页面', '不应进入正文'].join('\n') }));
  for (const [i, title] of [next.title, next.title, '相同', '已移除'].entries()) {
    const url = 'https://example.com/old' + i;
    fs.writeFileSync(path.join(dir, 'pages', hash(url) + '.json'), JSON.stringify({ title, url, at: 10 + i, body: '旧正文' + i }));
  }
  const c = getLanhuCatalogState(root, address).catalog!;
  assert.equal(c.pages.filter(p => p.syncedAt).length, 2);
  assert.equal(c.history?.length, 2);
  assert.equal(c.pages[1].stale, true);
  assert.equal(readLanhuCachedPage(root, address, first.url)?.body, '来自快照');
  assert.equal(readLanhuCachedPage(root, address, next.url)?.body, '旧正文1');
  assert.equal(fs.readdirSync(path.join(dir, 'pages')).length, 4);
});

test('#256 damaged records warn on catalog and search without blocking healthy text or PNG', async t => {
  const root = temp(t);
  saveLanhuCatalog(root, address, [first]);
  const dir = catalogDirectory(lanhuSnapshots(root), address);
  const prefix = path.join(dir, 'pages', hash(first.url));
  fs.mkdirSync(path.dirname(prefix), { recursive: true });
  const screenshotHash = createHash('sha256').update(png).digest('hex');
  fs.writeFileSync(prefix + '-' + screenshotHash + '.png', png);
  fs.writeFileSync(prefix + '.json', JSON.stringify({ ...first, at: 1, body: '健康正文', screenshotHash }));
  const host: Parameters<typeof manageCatalog>[3] = {
    run: async () => assert.fail(), sync: async () => assert.fail(), fetch: async () => assert.fail(),
  };
  const get = () => manageCatalog(root, address, { alias: 'proto', action: 'get' }, host);
  const bad = path.join(dir, 'pages', hash('retired') + '.json');
  for (const file of [bad, dir + '.json']) {
    for (const content of ['{', 'null', '[]', '{}']) {
      fs.writeFileSync(file, content);
      const state = await get();
      assert.ok('incomplete' in state && state.incomplete);
      assert.equal(state.code, 'LANHU_CACHE_INCOMPLETE');
      assert.match(state.compactText, /已同步 1 \/ 1 页[\s\S]*跳过 1 条[\s\S]*历史记录可能不完整/);
      const page = await manageCatalog(root, address, { alias: 'proto', action: 'page', pageUrl: first.url }, host);
      assert.equal(page.compactText, '健康正文');
      assert.ok('page' in page && page.page && 'screenshot' in page.page && page.page.screenshot);
      const result = await readLanhuSnapshot(root, address, false, async () => assert.fail(), '首页');
      assert.equal(result.incomplete, true);
      assert.match(result.compactText, /跳过 1 条[\s\S]*健康正文/);
      assert.equal(fs.readFileSync(file, 'utf8'), content);
    }
    fs.unlinkSync(file);
    assert.doesNotMatch((await get()).compactText, /不完整/);
  }
});

test('#258 distinguish misses, tied names, distinct matches, and browsing', async t => {
  const root = temp(t);
  const pages = ['订单 / 确认', '退款 / 确认', '会员设置'].map((title, i) =>
    ({ title, url: 'https://example.com/' + i }));
  saveLanhuCatalog(root, address, pages);
  const folder = path.join(catalogDirectory(lanhuSnapshots(root), address), 'pages');
  fs.mkdirSync(folder, { recursive: true });
  for (const [i, page] of pages.entries()) {
    const body = ['提交单号后可继续', '退款金额以实付款为准', '可管理会员等级'][i];
    fs.writeFileSync(path.join(folder, hash(page.url) + '.json'), JSON.stringify({ ...page, body, at: i + 1 }));
  }
  const ask = async (q: string) => (await readLanhuSnapshot(root, address, false, async () => assert.fail(), q)).compactText;
  const miss = await ask('这个页面上的天气预报在哪里');
  assert.match(miss, /未匹配到[\s\S]*已同步页面列表/);
  assert.doesNotMatch(miss, /## |可管理会员等级|实付款|提交单号/);
  const tied = await ask('确认');
  assert.match(tied, /同名页面[\s\S]*控件[\s\S]*## 退款 \/ 确认[\s\S]*## 订单 \/ 确认/);
  const exact = await ask('退款 / 确认');
  assert.match(exact, /实付款/);
  assert.doesNotMatch(exact, /同名页面/);
  const browse = await ask('  ');
  assert.equal(browse.match(/## /g)?.length, 3);
  assert.doesNotMatch(browse, /同名页面|未匹配到/);
});

test('only registered peers with the same document share the owner store', t => {
  const root = temp(t);
  const [owner, peer, unrelated] = ['owner', 'peer', 'other'].map(name => {
    const dir = path.join(root, name);
    fs.mkdirSync(dir);
    return new ShadowWorkspace(dir, path.join(root, 'cache'));
  });
  const source = { alias: 'proto', label: '蓝湖', kind: 'lanhu' as const, pluginId: 'lanhu-design', url: address, releaseVersion: 'v1' };
  for (const w of [owner, peer, unrelated]) saveConfiguredSource(w, source);
  fs.mkdirSync(path.dirname(sourceGroupsFile()), { recursive: true });
  const group = [{ id: 'group', path: owner.paths.projectRoot, folders: [owner.paths.projectRoot, peer.paths.projectRoot] }];
  fs.writeFileSync(sourceGroupsFile(), JSON.stringify(group));
  assert.equal(lanhuStore(peer, source).dir, owner.paths.rootDir);
  assert.equal(lanhuStore(unrelated, source).dir, unrelated.paths.rootDir);
  assert.equal(lanhuStore(peer, { url: address.replace('team', 'else') }).dir, peer.paths.rootDir);
  // #255 Pre-upgrade snapshots can exist under the full URL before the first catalog sync.
  const snapshots = lanhuSnapshots(peer.paths.rootDir);
  fs.mkdirSync(snapshots, { recursive: true });
  fs.writeFileSync(path.join(snapshots, hash(address) + '.json'), JSON.stringify({ at: 1, text: '旧快照' }));
  assert.equal(lanhuStore(peer, source).dir, peer.paths.rootDir);
  saveLanhuCatalog(peer.paths.rootDir, address, [first]);
  assert.equal(lanhuStore(peer, source).dir, peer.paths.rootDir);
  saveLanhuCatalog(owner.paths.rootDir, address, [next]);
  assert.equal(lanhuStore(peer, source).dir, owner.paths.rootDir);
  fs.writeFileSync(sourceGroupsFile(), '[]');
  assert.equal(lanhuStore(peer, source).dir, peer.paths.rootDir);
});

test('single-page refresh keeps batch selection and reports a manual capture', async t => {
  const root = temp(t);
  const second = { ...next, playerUrl: address.replace('one', 'two') };
  saveLanhuCatalog(root, address, [first, second], [first.url]);
  const host: Parameters<typeof manageCatalog>[3] = {
    run: async (_name, fn) => fn({ signal: new AbortController().signal, config: {}, cachePath: root }),
    sync: async () => [first, second],
    fetch: async (_ctx, pages) => pages.map(page => ({ ...page, body: '当前页正文' })),
  };
  await manageCatalog(root, address, { alias: 'proto', action: 'enqueue-refresh', pageUrl: second.url }, host);
  for (let i = 0; i < 50 && getLanhuCatalogState(root, address).queue?.running; i++)
    await new Promise(resolve => setTimeout(resolve, 10));
  const catalog = getLanhuCatalogState(root, address).catalog!;
  assert.deepEqual(catalog.selectedUrls, [first.url]);
  assert.equal(catalog.pages[0].syncedAt, undefined);
  assert.equal(catalog.pages[1].origin, 'manual');
});
