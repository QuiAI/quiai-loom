// Internal adapter. Loom supplies an already validated, project-specific cache.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import * as fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import { managedResourceRoot } from '../../../toolchain/runtime/plugin-resources.mjs';
import path from 'node:path';

const lockfile = createRequire(new URL('../../../toolchain/package.json', import.meta.url))('proper-lockfile');
const version = '1.6.7';
const home = managedResourceRoot('codegraph') ?? path.join(os.homedir(), '.config', 'quiteer-loom', 'tools', 'codegraph');
const shim = process.env.QUITEER_CODEGRAPH_CLI || path.join(home, 'node_modules', '@colbymchenry', 'codegraph', 'npm-shim.js');
const cache = process.env.QUITEER_PLUGIN_CACHE_DIR;
const env = {
  PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, HOME: cache, USERPROFILE: cache,
  TEMP: cache, TMP: cache, TMPDIR: cache, DO_NOT_TRACK: '1', CODEGRAPH_TELEMETRY: '0',
  CODEGRAPH_NO_DOWNLOAD: '1', NO_COLOR: '1', GIT_OPTIONAL_LOCKS: '0', GIT_TERMINAL_PROMPT: '0',
};

function fail(code) { throw new Error(code); }

function run(exe, args, cwd, timeout = 20_000) {
  return execFileSync(exe, args, {
    cwd, env, timeout, encoding: 'utf8', windowsHide: true, maxBuffer: 32 * 1024 * 1024,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
}

function cli(cwd, args, timeout) {
  return run(process.execPath, [shim, ...args], cwd, timeout);
}

function installed() {
  try { return path.isAbsolute(shim) && cli(cache, ['--version'], 5000).trim() === version; }
  catch { return false; }
}

const source = /\.(?:[cm]?[jt]sx?|vue|svelte|astro|rs|pyi?|go|java|cs|c|cpp|cc|cxx|h|hpp|rb|php|swift|kt|kts|dart|scala|lua|sh|sql|zig)$/i;
const manifests = /^(?:package\.json|tsconfig(?:\.[\w-]+)?\.json|Cargo\.toml|go\.mod|pyproject\.toml|pubspec\.yaml)$/;
const excluded = /(^|\/)(?:\.git|\.codegraph|node_modules|target|dist|build|vendor|\.venv|coverage)(\/|$)/;

// Only Git reads the host directory. CodeGraph never sees it as cwd or receives its path.
function snapshot(root, dest) {
  let listing;
  try {
    listing = run('git', ['-c', 'core.fsmonitor=false', 'ls-files', '-co', '--exclude-standard', '-z'], root);
  } catch { fail('CODEGRAPH_WORKSPACE'); }
  const hash = createHash('sha256');
  const files = [...new Set(listing.split('\0'))].sort();
  for (const file of files) {
    if (!file || excluded.test(file) || !(source.test(file) || manifests.test(path.posix.basename(file)))) continue;
    if (file.includes('\uFFFD') || file.includes('\\') || file.split('/').some(p => !p || p === '.' || p === '..')) {
      fail('CODEGRAPH_WORKSPACE');
    }
    const from = path.join(root, file);
    const stat = fs.lstatSync(from, { throwIfNoEntry: false });
    if (!stat || stat.isSymbolicLink()) continue;
    if (!stat.isFile() || fs.realpathSync(from) !== from) fail('CODEGRAPH_WORKSPACE');
    if (stat.size > 4194304) fail('CODEGRAPH_INCOMPLETE');
    const bytes = fs.readFileSync(from);
    hash.update(file).update('\0').update(String(bytes.length)).update('\0').update(bytes);
    if (dest) {
      const out = path.join(dest, file);
      fs.mkdirSync(path.dirname(out), { recursive: true, mode: 0o700 });
      fs.writeFileSync(out, bytes, { flag: 'wx', mode: 0o600 });
    }
  }
  return hash.digest('hex');
}

function location({ name, kind, filePath, startLine, relationships, lines }) {
  if (!name || !filePath || !Number.isInteger(startLine)) fail('CODEGRAPH_INCOMPLETE');
  return { name, kind, filePath, startLine, relationships, lines };
}

function query(dir, action, symbol) {
  const args = action === 'impact' ? ['--depth', '2'] : ['--limit', '100'];
  const raw = cli(dir, [action, symbol, '--json', ...args]).trim();
  if (!raw || /^ℹ Symbol .* not found/.test(raw)) fail('CODEGRAPH_SYMBOL');
  const response = JSON.parse(raw);
  if (action === 'query') {
    return { action, symbol, limit: 100, items: response.map(hit => location(hit.node)) };
  }
  if (response.ambiguous || response.filteredOut) fail('CODEGRAPH_SYMBOL');
  if (response.truncated) fail('CODEGRAPH_INCOMPLETE');
  const rows = action === 'impact' ? response.affected : response[action];
  return { action, symbol, targets: response.targets.map(location), items: rows.map(location) };
}

function checkIndex(dir) {
  const report = JSON.parse(cli(dir, ['status', '--json']));
  const index = report.index;
  if (!report.initialized || !report.fileCount || index?.state !== 'complete' || index.reindexRecommended ||
      index.filesWithParseErrors || index.filesOverSizeLimit || index.filesNeedingReindex ||
      report.unparsedLanguages?.length || Object.values(report.pendingChanges).some(Boolean)) fail('CODEGRAPH_INCOMPLETE');
  const { fileCount, nodeCount, edgeCount, dbSizeBytes, filesByLanguage } = report;
  return { version, fileCount, nodeCount, edgeCount, dbSizeBytes, filesByLanguage };
}

function execute(root, action, symbol) {
  const current = path.join(cache, 'current');
  const old = path.join(cache, '.previous');
  if (fs.existsSync(old)) {
    if (fs.existsSync(current)) fs.rmSync(old, { recursive: true });
    else fs.renameSync(old, current);
  }
  for (const name of fs.readdirSync(cache)) {
    if (name.startsWith('.stage-')) fs.rmSync(path.join(cache, name), { recursive: true });
  }
  const meta = path.join(current, 'snapshot.json');
  const info = fs.existsSync(meta) ? JSON.parse(fs.readFileSync(meta, 'utf8')) : null;
  const built = info?.version === version && fs.existsSync(path.join(current, '.codegraph', 'codegraph.db'));
  if (action === 'status') {
    if (!built) return { built: false };
    const { digest, ...stats } = info;
    return { ...stats, built: true, stale: digest !== snapshot(root) };
  }
  if (!installed()) fail('CODEGRAPH_MISSING');
  if (action !== 'build' && !built) fail('CODEGRAPH_STALE');
  const stage = fs.mkdtempSync(path.join(cache, '.stage-'));
  try {
    const tree = path.join(stage, 'source');
    fs.mkdirSync(tree);
    const digest = snapshot(root, tree);
    const reading = action !== 'build' && action !== 'sync';
    if (reading && digest !== info.digest) fail('CODEGRAPH_STALE');
    if (action !== 'build') {
      fs.cpSync(path.join(current, '.codegraph'), path.join(tree, '.codegraph'), { recursive: true });
    }
    if (reading) return query(tree, action, symbol);
    cli(tree, action === 'build' ? ['init', '--yes', '--local-only'] : ['sync'], 260_000);
    const stats = checkIndex(tree);
    if (snapshot(root) !== digest) fail('CODEGRAPH_STALE');
    const next = path.join(stage, 'next');
    fs.mkdirSync(next);
    fs.renameSync(path.join(tree, '.codegraph'), path.join(next, '.codegraph'));
    fs.writeFileSync(path.join(next, 'snapshot.json'), JSON.stringify({ ...stats, digest }));
    if (fs.existsSync(current)) fs.renameSync(current, old);
    fs.renameSync(next, current);
    fs.rmSync(old, { recursive: true, force: true });
    return { ...stats, built: true, stale: false };
  } finally {
    fs.rmSync(stage, { recursive: true, force: true });
  }
}

function main(args) {
  const root = fs.realpathSync(args.at(-1));
  const relative = path.relative(root, cache);
  if (args.at(-2) !== '--project' || !cache || fs.realpathSync(cache) !== process.cwd() ||
      (!path.isAbsolute(relative) && !relative.startsWith('..' + path.sep)) ||
      path.basename(cache) !== 'codegraph' || path.basename(path.dirname(cache)) !== 'plugins') fail('PLUGIN_STORAGE_UNSAFE');
  const [action, symbol] = args.slice(0, -2);
  if (action === 'doctor') {
    const ok = installed();
    let git = true;
    try { run('git', ['rev-parse', '--show-toplevel'], root); } catch { git = false; }
    return [
      { key: 'codegraph', label: 'CodeGraph CLI', status: ok ? 'pass' : 'fail',
        detail: ok ? version : '需要匹配当前平台的 CodeGraph CLI 运行组件。',
        ...(!ok && { missingRequired: 'component', installCmd:
          'shadow-check plugin resources install codegraph --json' }) },
      { key: 'git', label: 'Git 工作区', status: git ? 'pass' : 'fail', detail: git ? '可读取文件清单' : '请确认已安装 Git，并选择具体的 Git 仓库目录。' },
    ];
  }
  const simple = ['build', 'sync', 'status'].includes(action);
  if (simple ? args.length !== 3 : !['query', 'callers', 'callees', 'impact'].includes(action) ||
      args.length !== 4 || !symbol.trim() || /^-|[\0\r\n]/.test(symbol) || symbol.length > 256) fail('INVALID_PLUGIN_REQUEST');
  const release = lockfile.lockSync(cache, { lockfilePath: path.join(cache, '.lock'), stale: 600_000 });
  try { return execute(root, action, symbol); } finally { release(); }
}

try {
  console.log(JSON.stringify(main(process.argv.slice(2))));
} catch (error) {
  const code = error.code === 'ELOCKED' ? 'PLUGIN_BUSY'
    : /^(?:CODEGRAPH_[A-Z]+|PLUGIN_STORAGE_UNSAFE|INVALID_PLUGIN_REQUEST)$/.test(error.message)
      ? error.message : 'PLUGIN_CALL_FAILED';
  console.log(JSON.stringify({ ok: false, incomplete: true, code }));
  process.exitCode = 1;
}
