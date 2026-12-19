import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test, type TestContext } from 'node:test';
import { gzipSync } from 'node:zlib';
import { doctor, installQpilot, runQpilotAction } from '../../plugins/quiteer-pilot/src/doctor.mjs';
import { PluginMarket } from '../src/plugins/market.js';
import { ShadowWorkspace } from '../src/workspace/shadow-workspace.js';

function tempDir(t: TestContext): string {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'loom-qpilot-')));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function tarEntry(name: string, content: Buffer): Buffer {
  const header = Buffer.alloc(512);
  header.write(name, 0, 100, 'utf8');
  header.write('0000755\0', 100, 8, 'ascii');
  header.write('0000000\0', 108, 8, 'ascii');
  header.write('0000000\0', 116, 8, 'ascii');
  header.write(content.length.toString(8).padStart(11, '0') + '\0', 124, 12, 'ascii');
  header.write('00000000000\0', 136, 12, 'ascii');
  header.write('        ', 148, 8, 'ascii');
  header.write('0', 156, 1, 'ascii');
  header.write('ustar\0', 257, 6, 'ascii');
  header.write('00', 263, 2, 'ascii');
  let sum = 0;
  for (const byte of header) sum += byte;
  header.write(sum.toString(8).padStart(6, '0') + '\0 ', 148, 8, 'ascii');
  return Buffer.concat([header, content, Buffer.alloc((512 - (content.length % 512)) % 512)]);
}

function hostAsset(): string {
  if (process.platform === 'darwin') {
    return process.arch === 'arm64'
      ? 'qpilot-aarch64-apple-darwin.tar.gz'
      : 'qpilot-x86_64-apple-darwin.tar.gz';
  }
  return 'qpilot-x86_64-unknown-linux-gnu.tar.gz';
}

function fixture(t: TestContext) {
  const tmp = tempDir(t);
  const root = path.join(tmp, 'host');
  fs.mkdirSync(root);
  const market = new PluginMarket(new ShadowWorkspace(root, path.join(tmp, 'cache')), path.join(tmp, 'config'));
  return { tmp, root, market };
}

test('installQpilot verifies the release checksum and installs the managed binary', {
  skip: process.platform !== 'darwin' && process.platform !== 'linux',
}, async (t) => {
  const tmp = tempDir(t);
  const asset = hostAsset();
  const binary = Buffer.from("#!/bin/sh\necho 'quiteer-pilot 0.4.1'\n");
  const archive = gzipSync(tarEntry('qpilot', binary));
  const sha = createHash('sha256').update(archive).digest('hex');
  t.mock.method(globalThis, 'fetch', async (input: unknown) => {
    const url = String(input);
    if (url.endsWith(asset)) return new Response(new Uint8Array(archive));
    if (url.endsWith('SHA256SUMS.txt')) return new Response(`${sha}  ${asset}\n`);
    throw new Error('unexpected url: ' + url);
  });
  const result = await installQpilot({ dir: path.join(tmp, 'managed') });
  assert.equal(result.version, '0.4.1');
  assert.equal(path.basename(result.bin), 'qpilot');
  assert.deepEqual(fs.readFileSync(result.bin), binary);
  assert.ok(fs.statSync(result.bin).mode & 0o100);

  const mismatch = await runQpilotAction({ binaryPath: path.join(tmp, 'missing') }, 'upgrade', {});
  assert.equal(mismatch.ok, false);
  assert.equal(mismatch.code, 'BACKEND_MISSING');
  assert.match(mismatch.message, /未找到配置的 qpilot/);
});

test('installQpilot rejects a tampered archive', {
  skip: process.platform !== 'darwin' && process.platform !== 'linux',
}, async (t) => {
  const tmp = tempDir(t);
  const asset = hostAsset();
  t.mock.method(globalThis, 'fetch', async (input: unknown) => {
    const url = String(input);
    if (url.endsWith('SHA256SUMS.txt')) return new Response(`${'0'.repeat(64)}  ${asset}\n`);
    return new Response(new Uint8Array(gzipSync(tarEntry('qpilot', Buffer.from('bad')))));
  });
  await assert.rejects(installQpilot({ dir: path.join(tmp, 'managed') }), /校验失败/);
  assert.equal(fs.existsSync(path.join(tmp, 'managed', 'qpilot')), false);
});

test('doctor understands qpilot 0.4.1 macOS fields and reports actionable failures', {
  skip: process.platform === 'win32',
}, async (t) => {
  const tmp = tempDir(t);
  const bin = path.join(tmp, 'qpilot');
  fs.writeFileSync(
    bin,
    '#!/bin/sh\n' +
      `if [ "$1" = "doctor" ]; then printf '%s' '${JSON.stringify({
        arch: 'aarch64',
        browser: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
        browserError: null,
        daemonRunning: false,
        ok: true,
        skillStatus: 'missing',
        version: '0.4.1',
      })}'; exit 0; fi\n` +
      'exit 1\n',
  );
  fs.chmodSync(bin, 0o755);
  const checks = (await doctor({ binaryPath: bin })) as Array<Record<string, string>>;
  const byKey = new Map(checks.map((check) => [check.key, check]));
  assert.equal(byKey.get('qpilot-binary')?.status, 'pass');
  assert.equal(byKey.get('qpilot-binary')?.version, '0.4.1');
  assert.equal(byKey.get('qpilot-browser')?.status, 'pass');
  assert.match(byKey.get('qpilot-browser')?.detail ?? '', /Google Chrome/);
  assert.equal(byKey.get('qpilot-daemon')?.status, 'warn');
  assert.equal(byKey.get('qpilot-skill')?.status, 'warn');
  assert.match(byKey.get('qpilot-skill')?.detail ?? '', /尚未同步/);

  const missing = (await doctor({ binaryPath: path.join(tmp, 'absent') })) as Array<Record<string, string>>;
  assert.equal(missing[0].status, 'fail');
  assert.match(missing[0].installCmd ?? '', /一键安装.*releases\/latest/);
});

test('desktop qpilot action failures stay debuggable without tripping the circuit', async (t) => {
  const { tmp, market } = fixture(t);
  const enable = await market.command({ command: 'plugin_enable', id: 'quiteer-pilot' });
  assert.equal(enable.ok, true);
  const config = await market.command({
    command: 'plugin_config_set', id: 'quiteer-pilot', key: 'binaryPath', value: path.join(tmp, 'absent-qpilot'),
  });
  assert.equal(config.ok, true);
  for (let i = 0; i < 4; i++) {
    const res = await market.desktopData('quiteer-pilot', { action: 'upgrade' });
    assert.equal(res.ok, false);
    assert.match(String(res.message), /未找到配置的 qpilot/);
  }
  assert.equal(market.runtime.state('quiteer-pilot').status, 'idle');
  assert.equal(market.runtime.state('quiteer-pilot').consecutiveFailures, 0);
  const report = await market.command({ command: 'plugin_doctor', id: 'quiteer-pilot' });
  assert.equal(report.ok, false);
  assert.equal(report.doctor?.checks[0]?.status, 'fail');
  assert.ok(report.doctor?.checks[0]?.installCmd);
});

test('CLI and desktop share the configured qpilot path and report installation errors', async t => {
  const { market, tmp } = fixture(t);
  market.runtime.enable('quiteer-pilot', true);
  market.runtime.configSet('quiteer-pilot', 'binaryPath', path.join(tmp, 'missing'));
  const result = await market.command({ command: 'plugin_cli', id: 'quiteer-pilot', args: ['upgrade'] });
  assert.ok(!result.ok && result.incomplete && result.code === 'BACKEND_MISSING');
});
