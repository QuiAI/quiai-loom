// Shared, user-level executable resources. No workspace, credentials or project cache here.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const resourceIds = ['dbhub', 'context7', 'web-electron-verify', 'graphify', 'codegraph'];
export const platformKey = process.platform + '-' + process.arch;
export const resourceBase = () => path.join(os.homedir(), '.config', 'quiteer-loom', 'tools', 'plugin-resources');
export const validDigest = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);

export function readPointer(dir) {
  try {
    const doc = JSON.parse(fs.readFileSync(path.join(dir, 'active.json'), 'utf8'));
    return validDigest(doc.active) ? { active: doc.active, previous: validDigest(doc.previous) ? doc.previous : undefined } : {};
  } catch { return {}; }
}

export function installedResource(dir, id, sha, target = platformKey) {
  if (!validDigest(sha)) return;
  try {
    const root = path.join(dir, sha);
    if (!fs.lstatSync(dir).isDirectory() || !fs.lstatSync(root).isDirectory()) return;
    const data = JSON.parse(fs.readFileSync(path.join(root, '.installed.json'), 'utf8'));
    if (data.id === id && data.target === target && data.sha256 === sha && typeof data.version === 'string') {
      return { root, version: data.version, sha256: sha };
    }
  } catch { /* An incomplete version is never selected by the resolver. */ }
}

export function managedResourceRoot(id) {
  if (!resourceIds.includes(id)) return;
  const dir = path.join(resourceBase(), id);
  return installedResource(dir, id, readPointer(dir).active)?.root;
}
