import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { test, type TestContext } from 'node:test';
import { ShadowWorkspace } from '../src/workspace/shadow-workspace.js';
import { manageCatalog } from '../src/tools/lanhu-catalog.js';
import { sourceGroupsFile } from '../src/tools/global-sources.js';
import { previewImage } from '../src/tools/lanhu-pages.js';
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
