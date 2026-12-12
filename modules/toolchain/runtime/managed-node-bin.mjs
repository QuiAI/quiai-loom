import fs from 'node:fs';
import path from 'node:path';

/** Resolve a JS entry within a specific distribution. Never search the current project. */
export function resolveNodeBin(root, packageName, binName, expectedVersion) {
  if (!root || !path.isAbsolute(root)) return;
  try {
    const base = fs.realpathSync(root);
    const dir = fs.realpathSync(path.join(base, 'node_modules', packageName));
    if (!dir.startsWith(base + path.sep)) return;
    const pkg = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8'));
    if (pkg.name !== packageName || (expectedVersion && pkg.version !== expectedVersion)) return;
    const bin = typeof pkg.bin === 'string' ? pkg.bin : pkg.bin?.[binName];
    if (typeof bin !== 'string' || !bin || path.isAbsolute(bin)) return;
    const script = fs.realpathSync(path.resolve(dir, bin));
    if (script.startsWith(dir + path.sep) && fs.statSync(script).isFile()) return script;
  } catch { /* Incomplete or inaccessible installation. */ }
}

/** Resolve an existing package-manager shim without running the package manager. */
export function installedNodeBin(folder, packageName, binName, expectedVersion) {
  if (!path.isAbsolute(folder)) return;
  const root = path.basename(folder) === '.bin'
    ? path.resolve(folder, '../..')
    : process.platform === 'win32' ? folder : path.resolve(folder, '../lib');
  return resolveNodeBin(root, packageName, binName, expectedVersion);
}
