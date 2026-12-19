// Fallback for platforms without a signed Loom bundle. Only artifacts pinned in
// the application can be extracted. Nothing is resolved from the host project.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const execute = promisify(execFile);
const assets = JSON.parse(fs.readFileSync(new URL('./graph-assets.json', import.meta.url), 'utf8'));
const requirements = fileURLToPath(new URL('./graphify-requirements.txt', import.meta.url));
const bridge = fileURLToPath(new URL('../../plugins/graphify/src/bridge.py', import.meta.url));
const windows = process.platform === 'win32';
const python = root => path.join(root, 'python', windows ? 'python.exe' : 'bin/python3');
const packages = root => path.join(root, 'node_modules', '@colbymchenry');

export function graphRecipe(id, target) {
  let archives;
  if (id === 'graphify' && Object.hasOwn(assets.python, target)) archives = [assets.python[target]];
  if (id === 'codegraph' && target !== 'shim' && Object.hasOwn(assets.codegraph, target)) {
    archives = [assets.codegraph.shim, assets.codegraph[target]];
  }
  if (!archives) return;
  const version = id === 'graphify' ? '0.9.129' : '1.6.7';
  const hash = createHash('sha256').update(JSON.stringify({ id, target, version, archives }));
  if (id === 'graphify') hash.update(fs.readFileSync(requirements));
  return { id, version, target, sha256: hash.digest('hex'), archives };
}

function options(cwd, signal) {
  const { PATH, SystemRoot, HTTPS_PROXY, HTTP_PROXY, NO_PROXY } = process.env;
  return {
    cwd, signal, windowsHide: true, timeout: 600_000, maxBuffer: 1024 * 1024,
    env: { PATH, SystemRoot, HTTPS_PROXY, HTTP_PROXY, NO_PROXY,
      HOME: cwd, USERPROFILE: cwd, TMP: cwd, TEMP: cwd, TMPDIR: cwd,
      PIP_CONFIG_FILE: os.devNull, CODEGRAPH_NO_DOWNLOAD: '1', CODEGRAPH_TELEMETRY: '0', DO_NOT_TRACK: '1' },
  };
}

export async function verifyGraphRuntime(root, id, cwd, signal) {
  if (id !== 'graphify' && id !== 'codegraph') return;
  const opts = { ...options(cwd, signal), timeout: 30000 };
  try {
    if (id === 'graphify') {
      const { stdout } = await execute(python(root), ['-IsB', bridge, 'probe'], opts);
      const result = JSON.parse(stdout);
      if (result.supported && result.graphify === '0.9.129' && result.leiden) return;
    } else {
      const shim = path.join(packages(root), 'codegraph', 'npm-shim.js');
      const { stdout } = await execute(process.execPath, [shim, '--version'], opts);
      if (stdout.trim() === '1.6.7') return;
    }
  } catch { signal.throwIfAborted(); }
  throw new Error(id === 'graphify' ? 'Python、Graphify 或 Leiden 验证失败，请重新安装。' : 'CodeGraph CLI 版本或运行验证失败，请重新安装。');
}

export async function prepareGraphRuntime(item, stage, dest, download, signal, progress) {
  const tar = windows ? path.join(process.env.SystemRoot, 'System32', 'tar.exe') : '/usr/bin/tar';
  if (!fs.existsSync(tar)) throw new Error('系统缺少 tar 解压工具，请安装后重试。');
  fs.mkdirSync(dest, { mode: 0o700 });
  for (const [index, archive] of item.archives.entries()) {
    const raw = path.join(stage, index + '.tgz');
    await download(archive, raw, index);
    progress({ stage: 'extract' });
    const codegraph = item.id === 'codegraph';
    const folder = codegraph ? path.join(packages(dest), index ? 'codegraph-' + item.target : 'codegraph') : dest;
    fs.mkdirSync(folder, { recursive: true, mode: 0o700 });
    try {
      await execute(tar, ['-xzf', raw, '-C', folder, ...(codegraph ? ['--strip-components', '1'] : [])], options(stage, signal));
    } catch {
      signal.throwIfAborted();
      throw new Error('运行组件解压失败，请检查磁盘空间和目录权限。');
    }
  }
  if (item.id === 'graphify') {
    progress({ stage: 'dependencies' });
    // Use only the private interpreter and hash-locked wheels, never a system
    // pip, project config, source build, or user site-packages.
    try {
      await execute(python(dest), ['-IB', '-m', 'pip', '--isolated', '--disable-pip-version-check',
        '--no-cache-dir', '--no-input', 'install', '--no-compile', '--only-binary=:all:',
        '--require-hashes', '--index-url', 'https://pypi.org/simple', '-r', requirements], options(stage, signal));
    } catch (error) {
      signal.throwIfAborted();
      const reason = error.stderr?.split('\n').find(line => line.startsWith('ERROR:'));
      throw new Error('Graphify 依赖安装失败，请检查 PyPI 网络连接和磁盘空间。' + (reason?.slice(0, 240) ?? ''));
    }
  }
}
