import assert from 'node:assert/strict';
import { createHash, generateKeyPairSync, sign } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test, type TestContext } from 'node:test';
import { gzipSync } from 'node:zlib';
import { downloadParts, extractBundle, resourceManager, type ResourceProgress, type ResourceStatus } from '../runtime/install-resources.mjs';

const id = 'context7';
const target = 'win32-x64';
const origin = 'https://github.com/TaiAiAc/quiteer-loom-assets/releases/';
const pkg = 'node_modules/@upstash/context7-mcp/';
const { privateKey, publicKey } = generateKeyPairSync('ed25519');
const key = publicKey.export({ format: 'der', type: 'spki' });

function bundle(files: [string, string][]) {
  const index = Buffer.from(JSON.stringify(files.map(([name, text]) => [name, Buffer.byteLength(text), 0])));
  const header = Buffer.alloc(8);
  header.write('QLR1');
  header.writeUInt32BE(index.length, 4);
  return Buffer.concat([header, index, ...files.map(([, text]) => Buffer.from(text))]);
}

function release(tag: string, version: string, entry = 'dist/index.js') {
  const raw = bundle([
    [pkg + 'package.json', JSON.stringify({ name: '@upstash/context7-mcp', version, bin: { 'context7-mcp': entry } })],
    [pkg + entry, '// fixture ' + version],
  ]);
  const bytes = gzipSync(raw);
  const file = [id, version, target].join('-') + '.qlr.gz';
  const sha256 = createHash('sha256').update(bytes).digest('hex');
  const asset = { id, version, target, file, sha256, bytes: bytes.length, unpacked: raw.length };
  const catalog = { format: 1, tag, assets: [asset] };
  const signature = sign(null, Buffer.from(JSON.stringify(catalog)), privateKey).toString('base64');
  return { doc: { catalog, signature }, bytes, asset, url: origin + 'download/' + tag + '/' + file };
}

const first = release('resources-20261212.9', '4.9.9');
const second = release('resources-20261212.10', '4.9.10');
const status = (items: ResourceStatus[]) => items.find(item => item.id === id)!;

function fixture(t: TestContext) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'loom-components-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const base = path.join(root, 'shared');
  const dir = path.join(base, id);
  const bundled = path.join(root, 'bundled.json');
  const pointer = () => JSON.parse(fs.readFileSync(path.join(dir, 'active.json'), 'utf8'));
  const calls: string[] = [];
  const remote = {
    doc: first.doc,
    download: async (url: string, _signal: AbortSignal) => {
      const item = [first, second].find(entry => entry.url === url);
      assert.ok(item, 'unexpected asset URL: ' + url);
      return new Response(new Uint8Array(item.bytes));
    },
  };
  const manager = (platform = target) => resourceManager({
    base, bundled, key, target: platform,
    async request(url, signal) {
      calls.push(url);
      if (url === origin + 'latest/download/catalog-v1.json') return Response.json(remote.doc);
      return remote.download(url, signal);
    },
  });
  const offline = () => resourceManager({
    base, bundled, key, target,
    async request() { throw new Error('offline'); },
  });
  return { base, dir, bundled, pointer, remote, calls, manager, offline };
}

test('install, update and offline rollback select complete releases and preserve the previous pointer', async t => {
  const { manager, bundled, offline, remote, calls, pointer, dir } = fixture(t);
  fs.writeFileSync(bundled, JSON.stringify(first.doc));
  const { run } = manager();
  const initial = status(await run('status'));
  assert.equal(initial.version, undefined);
  assert.equal(initial.available, first.asset.version);
  assert.deepEqual(calls, []);
  const progress: ResourceProgress[] = [];
  const installed = status(await run('install', id, event => progress.push(event)));
  assert.equal(installed.version, first.asset.version);
  assert.equal(installed.update, false);
  assert.deepEqual(calls, [first.url]);
  assert.deepEqual(progress.map(event => event.stage), ['download', 'verify', 'extract']);
  assert.deepEqual(progress[0], { stage: 'download', received: first.asset.bytes, total: first.asset.bytes, percent: 100 });
  await assert.rejects(run('rollback', id), /没有可回退/);

  remote.doc = second.doc;
  const checked = status(await run('check'));
  assert.equal(checked.version, first.asset.version);
  assert.equal(checked.available, second.asset.version);
  assert.equal(checked.update, true);
  await run('install', id);
  assert.deepEqual(pointer(), { active: second.asset.sha256, previous: first.asset.sha256 });
  assert.equal(fs.readFileSync(path.join(dir, second.asset.sha256, pkg, 'dist/index.js'), 'utf8'), '// fixture 4.9.10');
  const disconnected = offline();
  await assert.rejects(disconnected.run('check'), /offline/);
  assert.equal(status(await disconnected.run('status')).previous, first.asset.version);
  assert.equal(status(await disconnected.run('rollback', id)).version, first.asset.version);
  assert.equal(status(await disconnected.run('install', id)).version, second.asset.version);
  await disconnected.run('install', id);
  assert.deepEqual(pointer(), { active: second.asset.sha256, previous: first.asset.sha256 });
});

test('a forged signature, older signed catalog or same-tag conflict cannot replace the trusted catalog', async t => {
  const { manager, remote, offline } = fixture(t);
  remote.doc = second.doc;
  const { run } = manager();
  await run('check');
  remote.doc = { catalog: first.doc.catalog, signature: second.doc.signature };
  await assert.rejects(run('check'), /签名无效/);
  for (const downgrade of [first.doc, release(second.doc.catalog.tag, '4.9.11').doc]) {
    remote.doc = downgrade;
    await assert.rejects(run('check'), /过旧或版本冲突/);
  }
  assert.equal(status(await offline().run('status')).available, second.asset.version);
});

test('an explicit check repairs a corrupt local catalog only with verified data', async t => {
  const { manager, remote, base, bundled } = fixture(t);
  const { run } = manager();
  fs.writeFileSync(bundled, JSON.stringify(first.doc));
  await run('check');
  const cache = path.join(base, 'catalog-v1.json');
  fs.writeFileSync(cache, '{');
  await assert.rejects(run('status'));
  remote.doc = { catalog: second.doc.catalog, signature: first.doc.signature };
  await assert.rejects(run('check'), /签名无效/);
  assert.equal(fs.readFileSync(cache, 'utf8'), '{');
  remote.doc = second.doc;
  assert.equal(status(await run('check')).available, second.asset.version);
});

test('resource writes refuse redirected installation directories', async t => {
  const { base, manager, dir } = fixture(t);
  const outside = base + '-outside';
  fs.mkdirSync(outside);
  fs.symlinkSync(outside, base, 'junction');
  await assert.rejects(manager().run('install', id), /目录无效/);
  await assert.rejects(manager().run('check'), /目录无效/);
  assert.deepEqual(fs.readdirSync(outside), []);
  fs.unlinkSync(base);
  fs.mkdirSync(base);
  fs.symlinkSync(outside, dir, 'junction');
  await assert.rejects(manager().run('install', id), /目录无效/);
  await assert.rejects(manager().run('cancel', id), /目录无效/);
  assert.deepEqual(fs.readdirSync(outside), []);
});

test('wrong-platform assets are never downloaded or activated', async t => {
  const { manager, calls, dir } = fixture(t);
  const { run } = manager('linux-arm64');
  await assert.rejects(run('install', id), /系统和架构/);
  assert.deepEqual(calls, [origin + 'latest/download/catalog-v1.json']);
  assert.equal(status(await run('status')).available, undefined);
  assert.deepEqual(fs.readdirSync(dir), []);
});

test('a failed SHA check or invalid package entry leaves the current installation intact', async t => {
  const { manager, remote, pointer, dir } = fixture(t);
  const { run } = manager();
  await run('install', id);
  remote.doc = second.doc;
  await run('check');
  const corrupted = Uint8Array.from(second.bytes);
  corrupted[corrupted.length - 1] ^= 1;
  remote.download = async () => new Response(corrupted);
  await assert.rejects(run('install', id), /完整性校验失败/);
  const malformed = release('resources-20261212.11', '4.9.11', 'wrong.js');
  remote.doc = malformed.doc;
  remote.download = async () => new Response(new Uint8Array(malformed.bytes));
  await run('check');
  await assert.rejects(run('install', id), /版本或入口不匹配/);
  assert.deepEqual(pointer(), { active: first.asset.sha256 });
  assert.deepEqual(new Set(fs.readdirSync(dir)), new Set(['active.json', first.asset.sha256]));
});

test('Graphify range requests allow connection reuse across release redirects', async t => {
  const { base, bundled } = fixture(t);
  fs.writeFileSync(bundled, JSON.stringify(first.doc));
  const requests: Headers[] = [];
  t.mock.method(globalThis, 'fetch', async (_url: URL, options: RequestInit) => {
    requests.push(new Headers(options.headers));
    return requests.length === 1
      ? Response.redirect('https://release-assets.githubusercontent.com/runtime')
      : new Response(null, { status: 503 });
  });
  const manager = resourceManager({ base, bundled, key, target: 'linux-x64' });
  await assert.rejects(manager.run('install', 'graphify'), /HTTP 503/);
  assert.equal(requests.length, 2);
  for (const headers of requests) {
    assert.equal(headers.get('range'), 'bytes=0-4194303');
    assert.equal(headers.has('connection'), false);
  }
});

test('large downloads resume at the next byte and refuse mismatched ranges', async () => {
  const controller = new AbortController();
  const ranges: string[] = [];
  const chunks = [
    ['0-3', 'ab'], // truncated after byte 1
    ['2-5', 'cdef'],
    ['6-8', 'ghi'],
  ];
  const response = (range: string, data: string) => new Response(data, {
    status: 206, headers: { 'Content-Range': 'bytes ' + range + '/9' },
  });
  const read = async (request: Parameters<typeof downloadParts>[0]) => {
    const result: Uint8Array[] = [];
    for await (const part of downloadParts(request, first.url, controller.signal, 9, 4)) result.push(part);
    return Buffer.concat(result).toString();
  };
  const data = await read(async (_url, _signal, range) => {
    ranges.push(range!);
    const [offset, text] = chunks.shift()!;
    return response(offset, text);
  });
  assert.equal(data, 'abcdefghi');
  assert.deepEqual(ranges, ['bytes=0-3', 'bytes=2-5', 'bytes=6-8']);
  assert.equal(await read(async () => new Response('abcdefghi')), 'abcdefghi');
  await assert.rejects(read(async () => response('1-4', 'bcde')), /分段不匹配/);
  await assert.rejects(read(async () => response('0-3', 'abcde')), /超过声明大小/);
  await assert.rejects(read(async () => response('0-3', '')), /分段不完整/);
});

test('a connection cut mid-stream cannot switch versions or leave partial package files', async t => {
  const { manager, remote, pointer, dir } = fixture(t);
  const { run } = manager();
  await run('install', id);
  remote.doc = second.doc;
  await run('check');
  remote.download = async () => new Response(new ReadableStream({
    start(controller) { controller.enqueue(new Uint8Array(second.bytes.subarray(0, 4))); },
    pull(controller) { controller.error(new Error('disconnected')); },
  }));
  await assert.rejects(run('install', id), /disconnected/);
  assert.deepEqual(pointer(), { active: first.asset.sha256 });
  assert.deepEqual(new Set(fs.readdirSync(dir)), new Set(['active.json', first.asset.sha256]));
});

test('unsafe paths and duplicate files are rejected before writing even the first valid file', t => {
  const { base } = fixture(t);
  const output = base + '-stage';
  for (const name of ['../outside', 'lib/../../outside', '..\\outside', '/absolute', 'C:/drive', 'lib/CON.txt', '.installed.json', 'first.js']) {
    fs.writeFileSync(base, bundle([['first.js', 'ok'], [name, 'bad']]));
    assert.throws(() => extractBundle(base, output), /无效的文件路径/, name);
    assert.equal(fs.existsSync(output), false);
  }
});

test('cancel interrupts a stalled download, cleans up and allows retry from another manager', { timeout: 8000 }, async t => {
  const { manager, remote, dir } = fixture(t);
  const original = remote.download;
  let started!: () => void;
  const downloading = new Promise<void>(resolve => { started = resolve; });
  remote.download = async (_url, signal) => {
    started();
    return new Promise<Response>((_, reject) => signal.addEventListener('abort', () => reject(signal.reason), { once: true }));
  };
  const pending = manager().run('install', id);
  await Promise.race([downloading, pending]);
  const { run } = manager();
  await assert.rejects(run('install', id), { code: 'ELOCKED' });
  await run('cancel', id);
  await assert.rejects(pending, /下载已取消/);
  assert.deepEqual(fs.readdirSync(dir), []);
  await assert.rejects(run('cancel', id), /没有进行中的下载/);
  remote.download = original;
  assert.equal(status(await run('install', id)).version, first.asset.version);
});

test('all desktop release platforms advertise both engines without network access', async () => {
  for (const target of ['darwin-arm64', 'darwin-x64', 'win32-x64', 'linux-x64']) {
    const resources = resourceManager({ target, request: async () => { throw new Error('unexpected network'); } });
    const list = await resources.run('status');
    assert.equal(list.find(p => p.id === 'graphify')?.available, '0.9.129');
    assert.equal(list.find(p => p.id === 'codegraph')?.available, '1.6.7');
  }
});

test('pinned graph downloads reject corrupt archives before extraction and keep settings untouched', async t => {
  const { base } = fixture(t);
  for (const id of ['graphify', 'codegraph']) {
    const stages: string[] = [];
    const manager = resourceManager({ base, target: 'darwin-arm64', async request(url) {
      assert.ok(url.startsWith(id === 'graphify' ? 'https://github.com/astral-sh/' : 'https://registry.npmjs.org/@colbymchenry/'));
      return new Response('corrupt');
    } });
    await assert.rejects(manager.run('install', id, event => stages.push(event.stage)), /完整性校验失败/);
    assert.ok(!stages.includes('extract'));
    assert.deepEqual(fs.readdirSync(path.join(base, id)), []);
  }
});

test('each desktop target offers all five managed plugins without catalog network access', async () => {
  for (const target of ['darwin-arm64', 'darwin-x64', 'linux-x64', 'win32-x64']) {
    const items = await resourceManager({ target, request: async () => { throw new Error('offline'); } }).run('status');
    assert.equal(items.length, 5);
    for (const item of items) assert.ok(item.available, target + ' ' + item.id);
  }
});
