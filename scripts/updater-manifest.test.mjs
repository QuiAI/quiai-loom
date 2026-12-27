import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { collectInstallers } from './updater-manifest.mjs';

const assets = [
  'Quiteer.Loom_aarch64.app.tar.gz', 'Quiteer.Loom_x64.app.tar.gz',
  'Quiteer.Loom_1.2.3_x64_en-US.msi', 'Quiteer.Loom_1.2.3_x64-setup.exe',
  'Quiteer.Loom_1.2.3_amd64.AppImage', 'Quiteer.Loom_1.2.3_amd64.deb', 'Quiteer.Loom-1.2.3-1.x86_64.rpm',
];
test('local desktop builds embed the release verification key and require signed versions', () => {
  const file = new URL('../apps/desktop/src-tauri/tauri.conf.json', import.meta.url);
  const { updater } = JSON.parse(readFileSync(file, 'utf8')).plugins;
  assert.equal(updater.requireSignedVersion, true);
  const [, encoded] = Buffer.from(updater.pubkey, 'base64').toString().split(/\r?\n/);
  const packet = Buffer.from(encoded || '', 'base64');
  assert.equal(packet.length, 42);
  // Minisign key ID shared by the already installed clients.
  assert.equal(packet.readBigUInt64LE(2), 0x0b0596556e4fb29cn);
});

test('a feed must contain exactly one installer for each supported update format', () => {
  const entries = collectInstallers([...assets, 'shadow-check-windows-x64.zip']);
  assert.equal(Object.keys(entries).length, 7);
  assert.equal(entries['darwin-aarch64-app'], assets[0]);
  assert.throws(() => collectInstallers(assets.slice(1)), /darwin-aarch64-app/);
  assert.throws(() => collectInstallers([...assets, 'another_x64-setup.exe']), /windows-x86_64-nsis/);
});
test('the release job signs every package with the advertised version and rejects a mismatched key', t => {
  const dir = mkdtempSync(path.join(tmpdir(), 'loom-updater-'));
  t.after(() => rmSync(dir, { force: true, recursive: true }));
  const cli = fileURLToPath(new URL('../node_modules/@tauri-apps/cli/tauri.js', import.meta.url));
  const script = fileURLToPath(new URL('./updater-manifest.mjs', import.meta.url));
  function key(name) {
    const file = path.join(dir, name);
    execFileSync(process.execPath, [cli, 'signer', 'generate', '--ci', '-p', '', '-w', file], { stdio: 'ignore' });
    return { private: readFileSync(file, 'utf8').trim(), public: readFileSync(file + '.pub', 'utf8').trim() };
  }
  const pair = key('fixture.key');
  const notes = path.join(dir, 'notes.md');
  writeFileSync(notes, '测试更新');
  for (const name of assets) writeFileSync(path.join(dir, name), name);
  const env = { ...process.env, TAURI_SIGNING_PRIVATE_KEY: pair.private, TAURI_SIGNING_PRIVATE_KEY_PASSWORD: '', LOOM_UPDATER_PUBLIC_KEY: pair.public };
  const generate = (env) => execFileSync(process.execPath, [script, dir, 'v1.2.3', 'test/loom', notes], { env, stdio: 'pipe' });
  generate(env);
  const feed = path.join(dir, 'latest.json');
  const { platforms, version, notes: text } = JSON.parse(readFileSync(feed, 'utf8'));
  assert.equal(version, '1.2.3');
  assert.equal(text, '测试更新');
  for (const [target, asset] of Object.entries(collectInstallers(assets))) {
    assert.equal(platforms[target].url, 'https://github.com/test/loom/releases/download/v1.2.3/' + asset);
    assert.match(Buffer.from(platforms[target].signature, 'base64').toString(), /\tversion:1\.2\.3/);
  }
  const original = JSON.parse(readFileSync(feed, 'utf8'));
  const sync = fileURLToPath(new URL('./sync-updater-notes.mjs', import.meta.url));
  const release = path.join(dir, 'release.json');
  function refresh(overrides = {}) {
    writeFileSync(release, JSON.stringify({
      tagName: 'v1.2.3', isDraft: false, isPrerelease: false, body: '## 正式说明\n\n- 新功能\n', ...overrides,
    }));
    execFileSync(process.execPath, [sync, 'v1.2.3', release, feed], { stdio: 'pipe' });
  }
  refresh();
  const updated = readFileSync(feed, 'utf8');
  assert.deepEqual(JSON.parse(updated), { ...original, notes: '## 正式说明\n\n- 新功能' });
  for (const invalid of [{ tagName: 'v1.2.4' }, { isDraft: true }, { isPrerelease: true }, { body: ' ' }]) {
    assert.throws(() => refresh(invalid));
    assert.equal(readFileSync(feed, 'utf8'), updated);
  }
  rmSync(feed);
  assert.throws(() => generate({ ...env, LOOM_UPDATER_PUBLIC_KEY: key('other.key').public }), /does not match/);
  assert.throws(() => readFileSync(feed), {code: 'ENOENT'});
});
