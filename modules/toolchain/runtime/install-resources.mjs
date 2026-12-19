import fs from 'node:fs';
import path from 'node:path';
import { createHash, randomUUID, verify } from 'node:crypto';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { createGunzip } from 'node:zlib';
import lockfile from 'proper-lockfile';
import { nodeRecipe, prepareNodeRuntime, verifyNodeRuntime } from './node-resources.mjs';
import { graphRecipe, prepareGraphRuntime, verifyGraphRuntime } from './graph-resources.mjs';
import { installedResource, platformKey, readPointer, resourceBase, resourceIds, validDigest } from './plugin-resources.mjs';

const origin = 'https://github.com/TaiAiAc/quiteer-loom-assets/releases/';
const publicKey = Buffer.from('MCowBQYDK2VwAyEAYt+VA3CxHre5y2WCCnQxMnkrCpFyaw88MNCz+5no/DM=', 'base64');
const MiB = 1024 ** 2;
const maxIndex = 12 * MiB;
const maxCatalog = 256 * 1024;
const parse = filename => JSON.parse(fs.readFileSync(filename, 'utf8'));
function requireValue(ok, message = '资源清单格式不正确。') {
  if (!ok) throw new Error(message);
}

export function verifyCatalog(document, key = publicKey) {
  const { catalog, signature } = document ?? {};
  requireValue(typeof signature === 'string' && catalog && verify(null, Buffer.from(JSON.stringify(catalog)),
    { key, format: 'der', type: 'spki' }, Buffer.from(signature, 'base64')), '资源清单签名无效，已停止安装。');
  requireValue(catalog.format === 1 && /^resources-\d{8}\.[1-9]\d{0,5}$/.test(catalog.tag)
    && Array.isArray(catalog.assets) && catalog.assets.length > 0 && catalog.assets.length <= 100);
  const seen = new Set();
  for (const a of catalog.assets) {
    requireValue(resourceIds.includes(a.id) && /^[\d.]+(?:\+[\d.]+)?$/.test(a.version)
      && /^(linux|darwin|win32)-(x64|arm64)$/.test(a.target) && !seen.has(a.id + a.target)
      && a.file === [a.id, a.version, a.target].join('-') + '.qlr.gz' && validDigest(a.sha256)
      && Number.isSafeInteger(a.bytes) && a.bytes > 0 && a.bytes <= 512 * MiB
      && Number.isSafeInteger(a.unpacked) && a.unpacked > 8 && a.unpacked <= 1536 * MiB);
    seen.add(a.id + a.target);
  }
  return catalog;
}

function atomicJson(file, value) {
  const tmp = file + '.' + randomUUID();
  try {
    fs.writeFileSync(tmp, JSON.stringify(value) + '\n', { flag: 'wx', mode: 0o600, flush: true });
    fs.renameSync(tmp, file);
  } finally { fs.rmSync(tmp, { force: true }); }
}

// Only regular files are representable. Validate the complete index before creating anything.
export function extractBundle(file, destination, cancel = () => {}) {
  const fd = fs.openSync(file, 'r');
  try {
    const size = fs.fstatSync(fd).size;
    function readExact(n) {
      const bytes = Buffer.alloc(n);
      let i = 0;
      while (i < n) {
        const count = fs.readSync(fd, bytes, i, n - i, null);
        requireValue(count > 0, '资源包不完整。');
        i += count;
      }
      return bytes;
    }
    const prefix = readExact(8);
    const length = prefix.readUInt32BE(4);
    requireValue(prefix.toString('ascii', 0, 4) === 'QLR1' && length <= maxIndex && length + 8 <= size);
    const files = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(readExact(length)));
    requireValue(Array.isArray(files) && files.length > 0 && files.length <= 60000);
    const seen = new Set();
    let total = 8 + length;
    for (const item of files) {
      requireValue(Array.isArray(item) && item.length === 3);
      const [name, bytes, executable] = item;
      requireValue(typeof name === 'string' && name.length <= 1024 && name !== '.installed.json'
        && !/[\\:<>"|?*\x00-\x1f]/.test(name)
        && name.split('/').every(part => part && !/[ .]$/.test(part) && !/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(part))
        && !seen.has(name) && Number.isSafeInteger(bytes) && bytes >= 0 && bytes <= 512 * MiB
        && (executable === 0 || executable === 1), '资源包包含无效的文件路径或大小。');
      seen.add(name);
      total += bytes;
    }
    requireValue(total === size, '资源包解压大小不符合清单。');
    fs.mkdirSync(destination, { mode: 0o700 });
    let index = 0;
    for (const [name, size, executable] of files) {
      if ((index++ % 64) === 0) cancel();
      const target = path.join(destination, name);
      fs.mkdirSync(path.dirname(target), { recursive: true, mode: 0o700 });
      const out = fs.openSync(target, 'wx', executable ? 0o700 : 0o600);
      try {
        let remain = size;
        while (remain) {
          const buf = readExact(Math.min(remain, MiB));
          fs.writeFileSync(out, buf);
          remain -= buf.length;
        }
      } finally { fs.closeSync(out); }
    }
  } finally { fs.closeSync(fd); }
}

function checkEntry(root, item) {
  const file = name => fs.statSync(path.join(root, name), { throwIfNoEntry: false })?.isFile();
  const pkg = (name, version, entry) => {
    const folder = 'node_modules/' + name;
    return file(folder + '/package.json') && parse(path.join(root, folder, 'package.json')).version === version
      && file(folder + '/' + entry);
  };
  const [pw, devtools] = item.version.split('+');
  const valid = {
    dbhub: () => item.version === '2.1.0' && pkg('@bytebase/dbhub', item.version, 'dist/index.js'),
    context7: () => pkg('@upstash/context7-mcp', item.version, 'dist/index.js'),
    'web-electron-verify': () => pkg('@playwright/cli', pw, 'playwright-cli.js')
      && pkg('chrome-devtools-mcp', devtools, 'out/Default/gen/src/bin/chrome-devtools-mcp.js'),
    codegraph: () => item.version === '1.6.7' && pkg('@colbymchenry/codegraph', item.version, 'npm-shim.js')
      && pkg('@colbymchenry/codegraph-' + item.target, item.version, item.target.startsWith('win32-') ? 'node.exe' : 'bin/codegraph'),
    graphify: () => item.version === '0.9.129' && file(item.target.startsWith('win32-') ? 'python/python.exe' : 'python/bin/python3'),
  };
  requireValue(valid[item.id]?.(), '资源包与当前插件的版本或入口不匹配。');
}

async function fetchResource(url, signal, range) {
  const hosts = ['github.com', 'release-assets.githubusercontent.com', 'objects.githubusercontent.com', 'registry.npmjs.org'];
  for (let i = 0; i < 5; i++) {
    const target = new URL(url);
    requireValue(target.protocol === 'https:' && hosts.includes(target.host) && !target.username && !target.password, '资源下载地址不受信任。');
    // Release downloads can sit on one slow CDN connection for the entire install.
    // Reconnect between bounded ranges. Ordinary catalog requests keep the default pooling.
    const headers = range ? { Range: range, Connection: 'close' } : {};
    const response = await fetch(target, { signal, redirect: 'manual', headers });
    if (response.ok) return response;
    await response.body?.cancel();
    const next = response.headers.get('location');
    if (response.status < 300 || response.status >= 400 || !next) throw new Error('无法从 ' + target.host + ' 获取资源（HTTP ' + response.status + '）。');
    url = new URL(next, target);
  }
  throw new Error('资源下载重定向次数过多。');
}

// A dropped connection should not force another complete download of a large runtime.
// Keep only the current range in memory and hash the complete stream before extraction.
export async function* downloadParts(request, url, signal, bytes, partSize = 4 * MiB) {
  if (bytes <= partSize) {
    const response = await request(url, signal);
    yield* response.body;
    return;
  }
  let retries = 0;
  for (let start = 0; start < bytes;) {
    signal.throwIfAborted();
    const end = Math.min(bytes, start + partSize) - 1;
    const response = await request(url, signal, 'bytes=' + start + '-' + end);
    if (start === 0 && response.status === 200) {
      // Some HTTP proxies ignore Range. A full response is valid only at offset zero.
      yield* response.body;
      return;
    }
    const expected = 'bytes ' + start + '-' + end + '/' + bytes;
    if (response.status !== 206 || response.headers.get('content-range') !== expected) {
      await response.body?.cancel();
      throw new Error('下载的资源分段不匹配，请重试。');
    }
    try {
      for await (const chunk of response.body) {
        if (start + chunk.length > end + 1) throw new RangeError('资源分段超过声明大小。');
        start += chunk.length;
        yield chunk;
      }
      if (start !== end + 1) throw new Error('资源分段不完整。');
    } catch (err) {
      if (signal.aborted || err instanceof RangeError || start > end || ++retries > 2) throw err;
      // Retry from the last byte handed to the pipeline, without duplicating the prefix.
    }
  }
}

async function downloadArchive(item, url, raw, signal, progress, request, algorithm = 'sha256') {
  const hash = createHash(algorithm);
  // Large bundles can take more than ten minutes. Time out a stalled connection
  // independently of the overall safety limit while continuing to accept slow data.
  const stalled = new AbortController();
  const network = AbortSignal.any([signal, stalled.signal]);
  const idle = setTimeout(() => stalled.abort(), 120_000);
  let received = 0;
  let last = -1;
  const meter = new Transform({
    transform(chunk, _, done) {
      idle.refresh();
      received += chunk.length;
      if (received > item.bytes) return done(new Error('资源包超过声明大小。'));
      hash.update(chunk);
      const percent = Math.floor(received * 100 / item.bytes);
      if (percent !== last) { last = percent; progress({ stage: 'download', received, total: item.bytes, percent }); }
      done(null, chunk);
    },
  });
  try {
    const parts = downloadParts(request, url, network, item.bytes);
    await pipeline(Readable.from(parts, { objectMode: false }), meter,
      fs.createWriteStream(raw, { flags: 'wx', mode: 0o600 }), { signal: network });
  } finally { clearTimeout(idle); }
  progress({ stage: 'verify' });
  requireValue(received === item.bytes && hash.digest('hex') === item[algorithm], '资源包完整性校验失败，已停止安装。');
}

async function download(item, url, raw, signal, progress, request) {
  await downloadArchive(item, url, raw, signal, progress, request);
  let bytes = 0;
  const limit = new Transform({
    transform(chunk, _, done) {
      bytes += chunk.length;
      if (bytes > item.unpacked) return done(new Error('资源包解压超过大小限制。'));
      done(null, chunk);
    },
  });
  await pipeline(fs.createReadStream(raw), createGunzip(), limit,
    fs.createWriteStream(raw + '.decoded', { flags: 'wx', mode: 0o600 }), { signal });
  requireValue(bytes === item.unpacked, '资源包解压大小不符合清单。');
}

function rank(tag) {
  const [date, release] = tag.slice(10).split('.');
  return Number(date) * 1000000 + Number(release);
}

// Only the CLI creates a production manager. The injected transport and trust root are for isolated tests.
export function resourceManager({
  base = resourceBase(), target = platformKey, key = publicKey, request = fetchResource,
  bundled = new URL('./plugin-catalog-v1.json', import.meta.url),
} = {}) {
  const cache = path.join(base, 'catalog-v1.json');
  function checkDirectory(dir) {
    const stat = fs.lstatSync(dir, { throwIfNoEntry: false });
    requireValue(!stat || stat.isDirectory(), '插件资源目录无效。');
  }
  function catalog(repairCache = false) {
    const candidates = [];
    if (fs.existsSync(bundled)) candidates.push(verifyCatalog(parse(bundled), key));
    if (fs.existsSync(cache)) {
      try { candidates.push(verifyCatalog(parse(cache), key)); }
      catch (error) {
        // Only an explicit check with a freshly verified catalog may replace an unreadable cache.
        if (!repairCache) throw error;
      }
    }
    return candidates.reduce((best, value) => !best || rank(value.tag) > rank(best.tag) ? value : best, undefined);
  }
  async function check() {
    const response = await request(origin + 'latest/download/catalog-v1.json', AbortSignal.timeout(25000));
    const chunks = [];
    let total = 0;
    for await (const bytes of response.body) {
      total += bytes.length;
      requireValue(total <= maxCatalog, '资源清单超过大小限制。');
      chunks.push(bytes);
    }
    const document = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    const next = verifyCatalog(document, key);
    fs.mkdirSync(base, { recursive: true, mode: 0o700 });
    const release = await lockfile.lock(base, { retries: 0, lockfilePath: path.join(base, '.catalog.lock') });
    try {
      const old = catalog(true);
      requireValue(!old || rank(next.tag) > rank(old.tag) || JSON.stringify(old) === JSON.stringify(next), '远端资源清单过旧或版本冲突。');
      atomicJson(cache, document);
      return next;
    } finally { await release(); }
  }
  function findAsset(current, id) {
    const signed = current?.assets.find(item => item.id === id && item.target === target);
    return signed ? { ...signed, archives: undefined } : graphRecipe(id, target) ?? nodeRecipe(id, target);
  }
  function list() {
    const current = catalog();
    return resourceIds.map(id => {
      const dir = path.join(base, id);
      const entry = findAsset(current, id);
      const { active, previous } = readPointer(dir);
      const installed = installedResource(dir, id, active, target);
      const backup = installedResource(dir, id, previous, target);
      return {
        id, target, version: installed?.version, previous: backup?.version,
        available: entry?.version, bytes: entry?.bytes, tag: current?.tag,
        update: Boolean(installed && entry && installed.sha256 !== entry.sha256),
      };
    });
  }
  async function run(action, id, progress = () => {}) {
    checkDirectory(base);
    if (action === 'status' || action === 'check') {
      requireValue(!id, '检查资源时请勿指定插件。');
      if (action === 'check') await check();
      return list();
    }
    requireValue(resourceIds.includes(id) && ['install', 'rollback', 'cancel'].includes(action), '未知的资源操作或插件。');
    const dir = path.join(base, id);
    checkDirectory(dir);
    const pointer = path.join(dir, 'active.json');
    const cancelFile = path.join(dir, '.cancel');
    const lockPath = path.join(dir, '.install.lock');
    if (action === 'cancel') {
      requireValue(fs.existsSync(lockPath), '当前没有进行中的下载。');
      atomicJson(cancelFile, true);
      return list();
    }
    fs.mkdirSync(dir, { mode: 0o700, recursive: true });
    requireValue(fs.lstatSync(dir).isDirectory() && fs.lstatSync(base).isDirectory(), '插件资源目录无效。');
    const release = await lockfile.lock(dir, { retries: 0, stale: 600000, lockfilePath: lockPath });
    let stage;
    const cancelled = () => requireValue(!fs.existsSync(cancelFile), '下载已取消。');
    const controller = new AbortController();
    const timer = setInterval(() => {
      if (fs.existsSync(cancelFile)) controller.abort();
    }, 300);
    try {
      fs.rmSync(cancelFile, { force: true });
      const { active, previous } = readPointer(dir);
      if (action === 'rollback') {
        const old = installedResource(dir, id, previous, target);
        requireValue(old, '没有可回退的版本。');
        checkEntry(old.root, { ...old, id, target });
        atomicJson(pointer, { active: previous, previous: active });
        return list();
      }
      const current = catalog() ?? await check();
      const item = findAsset(current, id);
      requireValue(item, '当前系统和架构尚无已验证的资源包。');
      const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(60 * 60_000)]);
      const graph = id === 'graphify' || id === 'codegraph';
      stage = fs.mkdtempSync(path.join(dir, '.tmp-'));
      const validate = async root => {
        checkEntry(root, item);
        if (item.nodePackage) {
          progress({ stage: 'probe' });
          await verifyNodeRuntime(item, root, stage, signal);
        } else if (graph) {
          progress({ stage: 'probe' });
          await verifyGraphRuntime(root, id, stage, signal);
        }
        cancelled();
      };
      let cached = installedResource(dir, id, item.sha256, target);
      if (cached) {
        try { await validate(cached.root); }
        catch (error) {
          if (signal.aborted) throw error;
          cached = undefined; // Repair a broken installation from verified artifacts.
        }
      }
      if (!cached) {
        const dest = path.join(stage, 'package');
        if (item.nodePackage) {
          await prepareNodeRuntime(item, stage, dest, (archive, raw) =>
            downloadArchive(archive, archive.url, raw, signal, progress, request, 'sha512'), signal, progress);
        } else if (item.archives) {
          await prepareGraphRuntime(item, stage, dest, (archive, raw, index) =>
            downloadArchive(archive, archive.url, raw, signal,
              event => progress({ ...event, part: index + 1, parts: item.archives.length }),
              request, archive.sha512 ? 'sha512' : 'sha256'), signal, progress);
        } else {
          const raw = path.join(stage, 'resource');
          const url = origin + 'download/' + current.tag + '/' + encodeURIComponent(item.file);
          await download(item, url, raw, signal, progress, request);
          cancelled();
          progress({ stage: 'extract' });
          extractBundle(raw + '.decoded', dest, cancelled);
        }
        await validate(dest);
        atomicJson(path.join(dest, '.installed.json'), item);
        const final = path.join(dir, item.sha256);
        const damaged = path.join(stage, 'damaged');
        if (fs.lstatSync(final, { throwIfNoEntry: false })?.isDirectory()) fs.renameSync(final, damaged);
        try { fs.renameSync(dest, final); }
        catch (error) {
          if (fs.existsSync(damaged)) fs.renameSync(damaged, final);
          throw error;
        }
      }
      cancelled();
      if (item.sha256 !== active) atomicJson(pointer, { active: item.sha256, previous: active });
      return list();
    } catch (err) {
      cancelled();
      throw err;
    } finally {
      clearInterval(timer);
      try {
        if (stage) fs.rmSync(stage, { force: true, recursive: true, maxRetries: 3 });
        fs.rmSync(cancelFile, { force: true });
      } finally { await release(); }
    }
  }
  return { run };
}

export async function resourceCli(argv) {
  try {
    const args = argv.filter(arg => !['--json', '--progress'].includes(arg));
    requireValue(args.length === 1 || args.length === 2, '请指定资源操作及对应插件。');
    const items = await resourceManager().run(args[0], args[1], progress => {
      if (argv.includes('--progress')) console.log(JSON.stringify(progress));
    });
    console.log(JSON.stringify({ ok: true, items }));
    return 0;
  } catch (error) {
    const message = error.code === 'ELOCKED' ? '此插件正在安装，请稍后再试。'
      : error.name === 'TimeoutError' || error.name === 'AbortError' ? '下载超时，请稍后重试。'
      : error.message === 'fetch failed' ? '无法连接组件下载服务，请检查网络后重试。' : error.message;
    const result = { ok: false, incomplete: true, code: 'PLUGIN_RESOURCE_ERROR', message };
    console.log(JSON.stringify(result));
    console.error(message);
    return 1;
  }
}
