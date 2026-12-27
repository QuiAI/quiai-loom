import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import lockfile from 'proper-lockfile';
import { z } from 'zod';
import { atomicJson } from '../../runtime/operation-history.mjs';
import type { ShadowWorkspace } from '../workspace/shadow-workspace.js';
import { hostedLanhu, lanhuOriginAllowed } from './lanhu-reader.js';
import { LanhuAuthError } from './lanhu-policy.js';
import { loginRequired } from './document-reader.js';

const pair = z.object({ name: z.string().min(1), value: z.string() });
export const storage = z.object({
  cookies: z.array(pair.extend({
    domain: z.string().min(1), path: z.string().startsWith('/'), expires: z.number().finite(),
    httpOnly: z.boolean(), secure: z.boolean(), sameSite: z.enum(['Strict', 'Lax', 'None']),
  }).passthrough()),
  origins: z.array(z.object({
    origin: z.string().url(), localStorage: z.array(pair),
    indexedDB: z.array(z.object({ name: z.string(), stores: z.array(z.unknown()) }).passthrough()).optional(),
  })),
  rejected: z.array(z.string()).optional(),
});
export type State = z.infer<typeof storage>;
const hash = (value: string) => createHash('sha256').update(value).digest('hex');

export function sessionFile(workspace: ShadowWorkspace, url: URL, prototype: boolean) {
  const dir = path.join(workspace.paths.rootDir, 'document-sessions');
  for (const entry of [workspace.paths.rootDir, dir]) {
    const stat = fs.lstatSync(entry, { throwIfNoEntry: false });
    if (stat && !stat.isDirectory()) throw new Error('站点登录目录不可用。');
  }
  return path.join(dir, hash((prototype ? 'lanhu:' : '') + url.origin) + '.json');
}

export function editSession<T>(file: string, edit: () => T): T {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const release = lockfile.lockSync(file, { realpath: false, stale: 30_000 });
  try { return edit(); } finally { release(); }
}

export function privateJson(file: string): unknown {
  try {
    const stat = fs.lstatSync(file, { throwIfNoEntry: false });
    if (!stat) return;
    if (!stat.isFile() || stat.nlink !== 1 || (process.platform !== 'win32' && (stat.mode & 0o077))) throw new Error();
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return;
    throw new Error('站点登录文件损坏或权限异常，请清除后重新登录。');
  }
}

// Apply the same origin and expiry checks to old snapshots and newly captured state.
export function scopedState(raw: unknown, url: URL, prototype: boolean): State | undefined {
  const parsed = storage.safeParse(raw);
  if (!parsed.success) throw new Error('站点登录数据无效，请清除后重新登录。');
  const hosted = prototype && hostedLanhu(url);
  const cookies = parsed.data.cookies.filter(c => c.value && (c.expires === -1 || c.expires > Date.now() / 1000) &&
    (!c.secure || url.protocol === 'https:') && (hosted ? /(^|\.)lanhuapp\.com$/i.test(c.domain) :
      c.domain === url.hostname || (c.domain.startsWith('.') && (url.hostname === c.domain.slice(1) || url.hostname.endsWith(c.domain)))))
    .map(c => hosted ? c : { ...c, domain: url.hostname });
  const origins = parsed.data.origins.filter(site => (site.localStorage.some(item => item.value) ||
    site.indexedDB?.some(db => db.stores.length)) && (hosted
    ? lanhuOriginAllowed(url, new URL(site.origin)) : site.origin === url.origin));
  return cookies.length || origins.length ? { cookies, origins } : undefined;
}

export function savedState(file: string, url: URL, prototype: boolean) {
  const raw = privateJson(file);
  if (raw === undefined) return;
  const state = scopedState(raw, url, prototype);
  const denied = (raw as State).rejected ?? [];
  return { state, denied, rejected: denied.includes(hash(url.href)) };
}

// A denial can be specific to a share. Keep the credentials usable for sibling URLs.
// Never let an older request overwrite a subsequent login or resurrect a forgotten one.
export async function withSavedState<T>(file: string, url: URL, prototype: boolean,
  run: (state?: State) => Promise<T>, explicit = false): Promise<T> {
  if (explicit) return run();
  const saved = savedState(file, url, prototype);
  if (!saved) return run();
  if (!saved.state) throw prototype ? new LanhuAuthError(loginRequired) : new Error(loginRequired);
  const update = (denied: boolean) => {
    if (saved.rejected === denied) return;
    editSession(file, () => {
      const current = savedState(file, url, prototype);
      if (!current?.state || JSON.stringify(current.state) !== JSON.stringify(saved.state)) return;
      const rejected = new Set(current.denied);
      if (denied) rejected.add(hash(url.href));
      else rejected.delete(hash(url.href));
      atomicJson(file, { ...current.state, rejected: [...rejected] });
    });
  };
  try {
    const result = await run(saved.state);
    update(false);
    return result;
  } catch (error) {
    if (error instanceof LanhuAuthError || (error instanceof Error && error.message === loginRequired)) update(true);
    throw error;
  }
}
