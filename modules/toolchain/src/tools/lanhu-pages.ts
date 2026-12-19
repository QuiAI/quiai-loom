import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import type { LanhuCachedPage, LanhuCatalogPage } from './lanhu-policy.js';

function params(url: URL) {
  const result = new URLSearchParams(url.search);
  for (const [name, value] of new URLSearchParams(url.hash.split('?')[1])) result.set(name, value);
  return result;
}

// Only the hosted player has a known document identity. Never pool arbitrary self-hosted paths.
export function documentKey(address: string) {
  const url = new URL(address);
  const query = params(url);
  const doc = query.get('docId') || query.get('document_id');
  return doc && url.protocol === 'https:' && /(^|\.)lanhuapp\.com$/i.test(url.hostname)
    ? JSON.stringify([url.origin, query.get('tid'), query.get('pid'), doc])
    : url.href;
}

export function pageId(page: { playerUrl?: string; pageId?: string }) {
  if (page.pageId) return page.pageId;
  if (!page.playerUrl) return;
  try { return params(new URL(page.playerUrl)).get('pageId') || undefined; }
  catch { return; }
}

export function uniquePages(pages: LanhuCatalogPage[], key: (p: LanhuCatalogPage) => string | undefined) {
  const result = new Map<string, LanhuCatalogPage | null>();
  for (const page of pages) {
    const id = key(page);
    if (id) result.set(id, result.has(id) ? null : page);
  }
  return result;
}

export type StoredPage = Omit<LanhuCachedPage, 'screenshotPath'> & { screenshotHash?: string };
const digest = (value: string | Buffer) => createHash('sha256').update(value).digest('hex');

// Prefer an exact pre-upgrade catalog. A link to another page of the document
// can then reuse the newest registered catalog, without moving any files.
export function catalogDirectory(root: string, address: string) {
  const key = documentKey(address);
  const canonical = path.join(root, digest(key));
  if (key === new URL(address).href || fs.existsSync(canonical) || !fs.existsSync(root)) return canonical;
  const legacy = path.join(root, digest(new URL(address).href));
  if (fs.existsSync(path.join(legacy, 'catalog.json'))) return legacy;
  let latest = 0;
  let result = canonical;
  for (const entry of fs.readdirSync(root, { withFileTypes: true })) {
    if (!entry.isDirectory() || !/^[a-f0-9]{64}$/.test(entry.name)) continue;
    const dir = path.join(root, entry.name);
    const file = path.join(dir, 'catalog.json');
    if (!fs.lstatSync(file, { throwIfNoEntry: false })?.isFile()) continue;
    try {
      const saved = JSON.parse(fs.readFileSync(file, 'utf8'));
      if (documentKey(saved.url) === key && saved.updatedAt > latest) {
        latest = saved.updatedAt;
        result = dir;
      }
    } catch { /* An unrelated corrupt catalog must not block a different source. */ }
  }
  return result;
}

export function screenshotFile(file: string, hash?: string) {
  if (hash && /^[a-f0-9]{64}$/.test(hash)) return file.slice(0, -5) + '-' + hash + '.png';
}

// Serve only verified PNG bytes, never grant the webview filesystem access to a cache directory.
export function previewImage(file?: string) {
  const expected = file?.match(/-([a-f0-9]{64})\.png$/)?.[1];
  if (!file || !expected) return;
  const stat = fs.lstatSync(file, { throwIfNoEntry: false });
  if (!stat?.isFile() || stat.nlink !== 1 || stat.size > 4 * 1024 * 1024) return;
  const data = fs.readFileSync(file);
  if (data.subarray(0, 8).toString('hex') === '89504e470d0a1a0a' && digest(data) === expected) {
    return 'data:image/png;base64,' + data.toString('base64');
  }
}

// Missing snapshots are normal. Keep unreadable ones distinct so callers can report partial data.
export function readSnapshotFile(file: string) {
  let parsed: unknown;
  try { parsed = JSON.parse(fs.readFileSync(file, 'utf8')); }
  catch (err) { return (err as NodeJS.ErrnoException).code === 'ENOENT' ? undefined : null; }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
  const { at, text, indexed } = parsed as Record<string, unknown>;
  if (typeof at !== 'number' || !Number.isFinite(new Date(at).getTime()) || typeof text !== 'string') return null;
  return { at, text, indexed: Boolean(indexed) };
}

export function previousSnapshot(dir: string, pages: LanhuCatalogPage[]) {
  return snapshotPage(readSnapshotFile(dir + '.json'), pages);
}

function snapshotPage(snapshot: ReturnType<typeof readSnapshotFile>, pages: LanhuCatalogPage[]): LanhuCachedPage | undefined {
  if (!snapshot || snapshot.indexed) return;
  const { at, text } = snapshot;
  const parts = /^蓝湖原型 · 当前可见正文\n\n([^\n]+)\n\n([^\n]+)\n([\s\S]+?)\n\n(?:可用页面\n|范围：)/.exec(text);
  if (!parts || !parts[3].trim()) return;
  // Legacy compact text is not a catalog. Require both an exact address and the full title.
  const page = pages.find(p => p.url === parts[1] && p.title === parts[2]);
  if (page) return { title: page.title, url: page.url, body: parts[3], at, origin: 'harness', pageId: pageId(page) };
}

export function indexPages(dir: string, pages: LanhuCatalogPage[]) {
  const folder = path.join(dir, 'pages');
  const byId = uniquePages(pages, pageId);
  const byTitle = uniquePages(pages, page => page.title);
  const byUrl = new Map(pages.map(p => [p.url, p]));
  const current = new Map<string, LanhuCachedPage>();
  const historical = new Map<string, LanhuCachedPage>();
  const candidates: LanhuCachedPage[] = [];
  let skipped = 0;
  const entries = fs.existsSync(folder) ? fs.readdirSync(folder, { withFileTypes: true }) : [];
  for (const entry of entries) {
    if (!entry.isFile() || !/^[a-f0-9]{64}\.json$/.test(entry.name)) continue;
    const file = path.join(folder, entry.name);
    let parsed: unknown;
    try { parsed = JSON.parse(fs.readFileSync(file, 'utf8')); }
    catch { skipped++; continue; }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) { skipped++; continue; }
    const { screenshotHash, ...p } = parsed as StoredPage;
    if (typeof p.url !== 'string' || entry.name !== digest(p.url) + '.json' || typeof p.title !== 'string' ||
        typeof p.at !== 'number' || !Number.isFinite(new Date(p.at).getTime()) ||
        typeof p.body !== 'string' || (!p.body.trim() && !(p.blank && p.body === ''))) {
      skipped++;
      continue;
    }
    const image = screenshotFile(file, screenshotHash);
    candidates.push(image && fs.existsSync(image) ? { ...p, screenshotPath: image } : p);
  }
  const snapshot = readSnapshotFile(dir + '.json');
  if (snapshot === null) skipped++;
  const legacy = snapshotPage(snapshot, pages);
  if (legacy) candidates.push(legacy);
  candidates.sort((a, b) => b.at - a.at || (a.url < b.url ? -1 : a.url > b.url ? 1 : 0));
  for (const item of candidates) {
    const direct = byUrl.get(item.url);
    const target = direct && (!item.pageId || !pageId(direct) || item.pageId === pageId(direct)) ? direct
      : item.pageId ? byId.get(item.pageId) : byTitle.get(item.title);
    if (!target) {
      if (item.body && !direct) historical.set(item.url, item);
      continue;
    }
    const stale = target.url !== item.url;
    if (stale && !item.body.trim()) continue;
    const prev = current.get(target.url);
    if (prev && (!prev.stale || stale)) continue;
    const sameImage = !item.screenshotPath && item.body && candidates.find(p => p.screenshotPath && p.body === item.body &&
      (p.url === item.url || (item.pageId && p.pageId === item.pageId) ||
        (!p.pageId && byTitle.get(p.title)?.url === target.url)));
    current.set(target.url, { ...item, title: target.title, url: target.url,
      ...(stale && { stale: true }), ...(sameImage && { screenshotPath: sameImage.screenshotPath }) });
  }
  return { current, historical, skipped, snapshot };
}

export function annotatePage(page: LanhuCatalogPage, saved?: LanhuCachedPage): LanhuCatalogPage {
  return { title: page.title, url: page.url, ...(page.playerUrl && { playerUrl: page.playerUrl }),
    ...(page.pageId && { pageId: page.pageId }),
    ...(saved && { syncedAt: saved.at, charCount: saved.body.length }),
    ...(saved?.blank && { blank: true }), ...(saved?.blankConfirmedBy && { blankConfirmedBy: saved.blankConfirmedBy }),
    ...(saved?.stale && { stale: true }), ...(saved?.origin && { origin: saved.origin }) };
}
