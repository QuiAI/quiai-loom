import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createInterface } from 'node:readline';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { feishuBridge, verificationUrl, type FeishuProgress } from '../../../apps/desktop/src/bridge/feishu';

const setup = 'https://open.feishu.cn/setup';
const authorize = 'https://accounts.feishu.cn/authorize';

test('web opens each official challenge once, handles opener errors privately and leaves QR manual', async t => {
  for (const url of ['http://open.feishu.cn', 'https://evilfeishu.cn', 'https://user@open.feishu.cn', 'https://open.feishu.cn:999']) {
    assert.equal(verificationUrl(url), '');
  }
  const opened: string[] = [];
  const original = Object.getOwnPropertyDescriptor(globalThis, 'window');
  t.after(() => {
    if (original) Object.defineProperty(globalThis, 'window', original);
    else Reflect.deleteProperty(globalThis, 'window');
  });
  Object.defineProperty(globalThis, 'window', { configurable: true, value: { __TAURI_INTERNALS__: {
    transformCallback: () => 1,
    async invoke(command: string, args: { url: string; progress: { onmessage: (line: string) => void } }) {
      if (command === 'open_source_url') {
        opened.push(args.url);
        if (args.url === setup) throw new Error('private-opener-output');
        return;
      }
      assert.equal(command, 'start_feishu_qr_login');
      for (const [stage, url] of [['setup', setup], ['authorize', authorize]]) {
        args.progress.onmessage(JSON.stringify({ stage, url }));
        await new Promise(resolve => setImmediate(resolve));
        args.progress.onmessage(JSON.stringify({ stage, url, qr: 'data:image/png;base64,AA==' }));
      }
      return '{"loggedIn":true,"authMode":"lark-cli"}';
    },
  } } });
  const events: FeishuProgress[] = [];
  await feishuBridge.startLogin({ mode: 'web', onProgress: event => events.push(event) });
  assert.deepEqual(opened, [setup, authorize]);
  assert.match(events.find(e => e.message)?.message ?? '', /系统浏览器/);
  assert.doesNotMatch(JSON.stringify(events), /private-opener-output/);
  assert.equal(events.find(e => e.stage === 'authorize')?.qr, undefined);
  assert.equal(events.at(-1)?.message, undefined);
  await feishuBridge.startLogin({ mode: 'lark-cli' });
  assert.deepEqual(opened, [setup, authorize]);
});

test('cancel ends the pending grant, retry persists only the CLI identity, restart and logout recheck it',
  { skip: process.platform === 'win32', timeout: 15000 }, async t => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'loom-feishu-'));
    t.after(() => fs.rmSync(home, { recursive: true, force: true }));
    const plugin = fileURLToPath(new URL('../../plugins/feishu-tables/src/cli.mjs', import.meta.url));
    const env = { HOME: home, PATH: home, TMPDIR: home };
    const options = { env, cwd: home, timeout: 8000 };
    const cli = path.join(home, 'lark-cli');
    fs.writeFileSync(cli, `#!${process.execPath}
const fs = require('node:fs');
const args = process.argv.slice(2);
const profile = process.env.HOME + '/profile';
if (args[0] === '--version') console.log('lark-cli version 1.0.100');
else if (args[0] === 'whoami') console.log(JSON.stringify({ identity:'user', appId:'test', available:fs.existsSync(profile) }));
else if (args[1] === 'qrcode') fs.writeFileSync('login.png','fake');
else if (args.includes('--no-wait')) console.log(JSON.stringify({verification_url:'${authorize}',device_code:'fake-private-code'}));
else if (args[1] === 'logout') fs.unlinkSync(profile);
else if (args.includes('--device-code')) {
  if (fs.existsSync(process.env.HOME + '/approve')) fs.writeFileSync(profile,'test');
  else setTimeout(() => process.exit(1), 6000);
} else process.exit(1);`, { mode: 0o700 });
    function run(...args: string[]) {
      const result = spawnSync(process.execPath, [plugin, ...args], { ...options, encoding: 'utf8' });
      assert.equal(result.status, 0, result.stderr);
      assert.doesNotMatch(result.stdout + result.stderr, /fake-private-code/);
      return JSON.parse(result.stdout.trim().split('\n').at(-1)!);
    }
    const login = spawn(process.execPath, [plugin, 'qr-login', '--progress'], options);
    const closed = once(login, 'close');
    let stderr = '', id = '';
    login.stderr.on('data', buf => { stderr += buf; });
    for await (const line of createInterface({ input: login.stdout })) {
      const event = JSON.parse(line);
      if (event.loginId) id = event.loginId;
      if (event.qr) assert.ok(run('login', '--mode', 'cancel:' + id).cancelRequested);
    }
    assert.equal((await closed)[0], 1);
    assert.equal(JSON.parse(stderr).code, 'FEISHU_LOGIN_CANCELLED');
    assert.equal(JSON.parse(stderr).incomplete, true);
    assert.equal(run('auth-status').loggedIn, false);
    fs.writeFileSync(path.join(home, 'approve'), '');
    assert.equal(run('qr-login', '--progress').loggedIn, true);
    const file = path.join(home, '.config/quiteer-loom/secrets/feishu-session.json');
    assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')), { authMode: 'lark-cli' });
    assert.equal(fs.statSync(file).mode & 0o777, 0o600);
    assert.equal(run('auth-status').loggedIn, true);
    assert.equal(run('logout').loggedIn, false);
    assert.equal(run('auth-status').loggedIn, false);
    assert.deepEqual(fs.readdirSync(path.dirname(file)), []);
  });
