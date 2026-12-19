// Install the locked dependency tree with Loom's own Node. Never invoke the
// user's package manager, inherit its credentials, or run lifecycle scripts.
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import { resolveNodeBin } from './managed-node-bin.mjs';

const exec = promisify(execFile);
const npm = {
  url: 'https://registry.npmjs.org/npm/-/npm-11.8.0.tgz', bytes: 2710490,
  sha512: '9f5f6c25e5be44629d907a3c482739c614b090a8505057d9685cd273e12c6172e34aa215d2d97bd9a0d8415bb356f7eb6f2b06c1d690b0d2cdcb9f09d7410149',
};
const tools = {
  context7: [['@upstash/context7-mcp', 'context7-mcp']],
  dbhub: [['@bytebase/dbhub', 'dbhub']],
  'web-electron-verify': [['@playwright/cli', 'playwright-cli'], ['chrome-devtools-mcp', 'chrome-devtools-mcp']],
};
const lock = id => fs.readFileSync(new URL('./' + id + '-lock.json', import.meta.url));

export function nodeRecipe(id, target) {
  if (!Object.hasOwn(tools, id) || !['darwin-arm64', 'darwin-x64', 'linux-x64', 'win32-x64'].includes(target)) return;
  const bytes = lock(id);
  const deps = JSON.parse(bytes).packages[''].dependencies;
  const version = tools[id].map(([pkg]) => deps[pkg]).join('+');
  const sha256 = createHash('sha256').update(npm.sha512).update(target).update(bytes).digest('hex');
  return { id, target, version, sha256, nodePackage: true };
}

function options(stage, signal) {
  const { PATH, SystemRoot, HTTPS_PROXY, HTTP_PROXY, NO_PROXY } = process.env;
  return { cwd: stage, signal, timeout: 600_000, windowsHide: true, maxBuffer: 2 ** 20,
    env: { PATH, SystemRoot, HTTPS_PROXY, HTTP_PROXY, NO_PROXY, HOME: stage, USERPROFILE: stage,
      TMPDIR: stage, TMP: stage, TEMP: stage, APPDATA: stage, LOCALAPPDATA: stage,
      CHROME_DEVTOOLS_MCP_NO_UPDATE_CHECKS: '1', CHROME_DEVTOOLS_MCP_NO_USAGE_STATISTICS: '1' } };
}

export async function prepareNodeRuntime(item, stage, dest, download, signal, progress) {
  const raw = path.join(stage, 'npm.tgz');
  await download(npm, raw);
  progress({ stage: 'extract' });
  const tar = process.platform === 'win32' ? path.join(process.env.SystemRoot, 'System32', 'tar.exe') : '/usr/bin/tar';
  const opts = options(stage, signal);
  const installer = path.join(stage, 'installer');
  fs.mkdirSync(installer, { mode: 0o700 });
  const bytes = lock(item.id);
  const { packages } = JSON.parse(bytes);
  for (const [key, entry] of Object.entries(packages)) {
    if (key && (!entry.resolved?.startsWith('https://registry.npmjs.org/') || !entry.integrity?.startsWith('sha512-'))) {
      throw new Error('依赖锁定清单无效，请更新 Loom。');
    }
  }
  fs.mkdirSync(dest, { mode: 0o700 });
  fs.writeFileSync(path.join(dest, 'package-lock.json'), bytes);
  fs.writeFileSync(path.join(dest, 'package.json'), JSON.stringify({ ...packages[''], private: true }));
  try {
    await exec(tar, ['-xzf', raw, '-C', installer], opts);
    progress({ stage: 'dependencies' });
    await exec(process.execPath, [path.join(installer, 'package/bin/npm-cli.js'), 'ci',
      '--cache', path.join(stage, 'cache'), '--registry=https://registry.npmjs.org',
      '--maxsockets=6', '--ignore-scripts', '--no-bin-links', '--no-audit', '--no-fund', '--no-update-notifier'],
    { ...opts, cwd: dest });
  } catch (error) {
    signal.throwIfAborted();
    throw new Error(error.code === 'ENOENT' ? '缺少系统 tar 解压工具。' : '运行组件安装失败，请检查 npm 官方仓库连接和磁盘空间。');
  }
}

export async function verifyNodeRuntime(item, root, stage, signal) {
  for (const [pkg, bin] of tools[item.id]) {
    const script = resolveNodeBin(root, pkg, bin);
    if (!script) throw new Error('未找到运行组件 ' + pkg);
    try {
      // DBHub has no --help mode. Probe its in-memory database and close stdio.
      const args = item.id === 'dbhub' ? ['--demo', '--transport', 'stdio'] : ['--help'];
      const probe = exec(process.execPath, [script, ...args], { ...options(stage, signal), timeout: 20000 });
      probe.child.stdin.end();
      await probe;
    } catch {
      signal.throwIfAborted();
      throw new Error(pkg + ' 启动检查失败，请重新安装。');
    }
  }
}
