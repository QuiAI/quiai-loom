import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs';
import { createServer } from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { createInterface } from 'node:readline';
import test, { type TestContext } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';

const plugin = fileURLToPath(new URL('../../plugins/feishu-tables/src/cli.mjs', import.meta.url));
const app = { QUITEER_FEISHU_APP_ID: 'fixture-id', QUITEER_FEISHU_APP_SECRET: 'fixture-secret' };
const web = ['login', '--mode', 'web'];
const callback = 'http://127.0.0.1:41928/feishu/callback';

async function fixture(t: TestContext) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'feishu-oauth-'));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const project = path.join(home, 'project');
  fs.mkdirSync(project);
  const session = path.join(home, '.config/quiteer-loom/secrets/feishu-session.json');
  const save = (value: object) => {
    fs.mkdirSync(path.dirname(session), { recursive: true });
    fs.writeFileSync(session, JSON.stringify(value), { mode: 0o600 });
  };
  const read = () => JSON.parse(fs.readFileSync(session, 'utf8'));
  const grants: string[] = [];
  const server = createServer(async (req, res) => {
    const url = new URL(req.url!, 'http://127.0.0.1');
    const json = (data: object, status = 200) => {
      res.writeHead(status, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(data));
    };
    if (url.pathname === '/open-apis/authen/v1/authorize') {
      const params = url.searchParams;
      if (params.get('client_id') !== app.QUITEER_FEISHU_APP_ID || params.get('redirect_uri') !== callback
        || !params.get('state') || params.get('response_type') !== 'code') return json({}, 400);
      const target = new URL(callback);
      target.searchParams.set('state', params.get('state')!);
      target.searchParams.set('code', 'fixture-code');
      res.writeHead(302, { location: target.href });
      res.end();
      return;
    }
    if (url.pathname === '/open-apis/authen/v2/oauth/token' && req.method === 'POST') {
      let body = '';
      for await (const chunk of req) body += chunk;
      const data = JSON.parse(body);
      grants.push(data.grant_type);
      if (data.client_id !== app.QUITEER_FEISHU_APP_ID || data.client_secret !== app.QUITEER_FEISHU_APP_SECRET) {
        return json({ error: 'invalid_client' }, 401);
      }
      if (data.grant_type === 'authorization_code' && data.code === 'fixture-code' && data.redirect_uri === callback) {
        return json({ access_token: 'fixture-access', refresh_token: 'fixture-refresh', expires_in: 7200 });
      }
      if (data.grant_type === 'refresh_token' && data.refresh_token === 'fixture-refresh') {
        return json({ access_token: 'renewed-access', refresh_token: 'renewed-refresh', expires_in: 7200 });
      }
      return json({ error: 'invalid_grant', error_description: 'fixture-secret' }, 400);
    }
    if (url.pathname === '/open-apis/authen/v1/user_info' && req.headers.authorization === 'Bearer fixture-access') {
      return json({ code: 0, data: { name: '测试成员' } });
    }
    if (url.pathname.startsWith('/open-apis/bitable/v1/apps/app/tables/tbl/')
      && req.headers.authorization === 'Bearer renewed-access') {
      const items = url.pathname.endsWith('/fields') ? [{ field_name: '名称', type: 1 }]
        : [{ record_id: 'rec', fields: { 名称: '续期后读取' } }];
      return json({ code: 0, data: { items, has_more: false } });
    }
    json({}, 403);
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => { server.closeAllConnections(); server.close(); });
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  const origin = 'http://127.0.0.1:' + address.port;

  // Only the test process redirects official endpoints. Never launch the system browser or a real CLI.
  const preload = path.join(home, 'local.mjs');
  fs.writeFileSync(path.join(home, process.platform === 'win32' ? 'lark-cli.exe' : 'lark-cli'), 'damaged', { mode: 0o700 });
  fs.writeFileSync(preload, `
    import fs from 'node:fs';
    import cp from 'node:child_process';
    import { EventEmitter } from 'node:events';
    import { syncBuiltinESMExports } from 'node:module';
    const blocked = () => {
      fs.writeFileSync(process.env.HOME + '/unexpected', '');
      throw Error('unexpected CLI probe, process or request');
    };
    const exists = fs.existsSync;
    fs.existsSync = file => String(file).includes('lark-cli') ? blocked() : exists(file);
    const send = globalThis.fetch;
    globalThis.fetch = (input, init) => {
      const url = new URL(input);
      if (url.origin !== 'https://open.feishu.cn') return blocked();
      return send('${origin}' + url.pathname + url.search, init);
    };
    cp.execFile = blocked;
    cp.spawn = (file, args) => {
      if (!['open', 'xdg-open', 'rundll32.exe'].includes(file) || process.argv.includes('--progress')) return blocked();
      const url = new URL(args.at(-1));
      if (url.origin !== 'https://accounts.feishu.cn') return blocked();
      const browser = Object.assign(new EventEmitter(), { unref() {} });
      send('${origin}' + url.pathname + url.search)
        .then(res => browser.emit('exit', res.ok ? 0 : 1), err => browser.emit('error', err));
      return browser;
    };
    syncBuiltinESMExports();
  `);
  const run = async (args: string[], env: NodeJS.ProcessEnv = {}, onAuthorize?: (url: URL, id: string) => Promise<void>) => {
    const child = spawn(process.execPath, ['--import', pathToFileURL(preload).href, plugin, ...args], {
      cwd: project, timeout: 8000, windowsHide: true,
      env: { HOME: home, USERPROFILE: home, TEMP: home, TMP: home, TMPDIR: home, PATH: home, SystemRoot: process.env.SystemRoot, ...env },
    });
    const closed = once(child, 'close');
    let stderr = '', id = '', result;
    child.stderr.on('data', chunk => { stderr += chunk; });
    try {
      for await (const line of createInterface({ input: child.stdout })) {
        assert.doesNotMatch(line, /fixture-(?:secret|access|refresh|code)|renewed-(?:access|refresh)/);
        const event = JSON.parse(line);
        if (event.stage === 'prepare') id = event.loginId;
        else if (event.stage === 'authorize') {
          assert.match(id, /^[a-f0-9]{32}$/);
          assert.equal(event.qr, undefined);
          const url = new URL(event.url);
          assert.equal(url.origin, 'https://accounts.feishu.cn');
          assert.ok(onAuthorize);
          await onAuthorize(url, id);
        } else result = event;
      }
      const [status] = await closed;
      assert.equal(fs.existsSync(path.join(home, 'unexpected')), false);
      assert.doesNotMatch(stderr, /fixture-(?:secret|access|refresh|code)|renewed-(?:access|refresh)/);
      if (status !== 0) {
        assert.equal(status, 1, stderr);
        const failure = JSON.parse(stderr);
        assert.equal(failure.ok, false);
        assert.equal(failure.incomplete, true);
        assert.equal(result, undefined);
        return failure;
      }
      assert.equal(stderr, '');
      return result;
    } finally {
      if (child.exitCode === null) child.kill();
    }
  };
  return { run, session, read, save, grants, origin };
}

test('web rejects missing or incomplete OAuth credentials without using tenant or CLI credentials', async t => {
  const { run, save, read, session } = await fixture(t);
  assert.equal((await run(web)).code, 'FEISHU_WEB_UNCONFIGURED');
  assert.ok(!fs.existsSync(session));
  const tenant = { authMode: 'self-built', appId: 'tenant', appSecret: 'tenant-secret' };
  save(tenant);
  assert.equal((await run([...web, '--progress'], { QUITEER_FEISHU_APP_ID: 'partial' })).code, 'FEISHU_WEB_UNCONFIGURED');
  assert.deepEqual(read(), tenant);
  assert.deepEqual(fs.readdirSync(path.dirname(session)), [path.basename(session)]);
});

test('web uses OAuth with or without progress, renews personal tokens in auto and logs out without CLI probes', async t => {
  const { run, read, save, session, grants, origin } = await fixture(t);
  assert.equal((await run(['auth-status'], app)).loggedIn, false);
  const login = await run([...web, '--progress'], app, async url => {
    const redirect = await fetch(origin + url.pathname + url.search, { redirect: 'manual' });
    assert.equal(redirect.status, 302);
    const target = new URL(redirect.headers.get('location')!);
    const bad = new URL(target);
    bad.searchParams.set('state', 'wrong');
    assert.equal((await fetch(bad)).status, 400);
    assert.equal(fs.existsSync(session), false);
    assert.equal((await fetch(target)).status, 200);
  });
  assert.deepEqual(login, { loggedIn: true, userName: '测试成员', authMode: 'oauth-qr' });
  if (process.platform !== 'win32') assert.equal(fs.statSync(session).mode & 0o777, 0o600);
  assert.equal((await run(['auth-status'])).userName, '测试成员');
  assert.deepEqual(await run(web, { QUITEER_FEISHU_APP_ID: 'partial' }), login);
  save({ ...read(), expiresAt: 1 });
  const table = await run(['list', '--url', 'https://team.feishu.cn/base/app?table=tbl']);
  assert.equal(table.rows[0].values.名称, '续期后读取');
  assert.equal(read().refreshToken, 'renewed-refresh');
  assert.deepEqual(grants, ['authorization_code', 'authorization_code', 'refresh_token']);
  assert.deepEqual(await run(['logout']), { loggedIn: false });
  assert.equal(fs.existsSync(session), false);
  assert.equal((await run(['auth-status'], app)).loggedIn, false);
});

test('OAuth cancellation and rejected exchanges leave the previous session intact', async t => {
  const { run, save, read, session, grants } = await fixture(t);
  const previous = { authMode: 'lark-cli' };
  save(previous);
  const cancelled = await run([...web, '--progress'], app, async (_, id) => {
    assert.deepEqual(await run(['login', '--mode', 'cancel:' + id]), { cancelRequested: true });
  });
  assert.equal(cancelled.code, 'FEISHU_LOGIN_CANCELLED');
  assert.deepEqual(read(), previous);
  const failed = await run([...web, '--progress'], app, async url => {
    const target = new URL(callback);
    target.searchParams.set('state', url.searchParams.get('state')!);
    target.searchParams.set('code', 'rejected');
    assert.equal((await fetch(target)).status, 500);
  });
  assert.equal(failed.code, 'FEISHU_AUTH_FAILED');
  assert.deepEqual(grants, ['authorization_code']);
  assert.deepEqual(read(), previous);
  assert.deepEqual(fs.readdirSync(path.dirname(session)), [path.basename(session)]);
});

test('status renews expired OAuth sessions and never reports a rejected refresh as logged in', async t => {
  const { run, save, read, grants } = await fixture(t);
  const configured = { authMode: 'oauth-qr', appId: app.QUITEER_FEISHU_APP_ID, appSecret: app.QUITEER_FEISHU_APP_SECRET };
  save(configured);
  assert.equal((await run(['auth-status'])).loggedIn, false);
  save({ ...configured, accessToken: 'fixture-access', refreshToken: 'fixture-refresh', expiresAt: 1 });
  const status = await run(['auth-status']);
  assert.equal(status.loggedIn, true);
  assert.ok(status.expiresAt > Date.now());
  const expired = { ...read(), expiresAt: 1 };
  save(expired);
  assert.equal((await run(['auth-status'])).code, 'FEISHU_AUTH_FAILED');
  assert.deepEqual(read(), expired);
  assert.deepEqual(grants, ['refresh_token', 'refresh_token']);
});
