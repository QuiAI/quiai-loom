import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { parseFeishuGrid } from '@quiai/loom-protocol';
import { feishuWeb } from '../src/cli/feishu-web.js';
import { launchDocumentBrowser } from '../src/tools/document-session.js';

test('Feishu web is independent from a broken CLI and restores a verified isolated browser session', {
  skip: !process.env.LOOM_TEST_DOCUMENT_BROWSER,
}, async t => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'loom-web-'));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  t.mock.method(os, 'homedir', () => home);
  const originalEnv = process.env;
  process.env = { ...originalEnv, QUITEER_FEISHU_APP_ID: '', QUITEER_FEISHU_APP_SECRET: '' };
  t.after(() => { process.env = originalEnv; });
  const env = { HOME: home, USERPROFILE: home, PATH: home, TMPDIR: home, SHADOW_TOOLCHAIN_CACHE_DIR: path.join(home, 'cache') };
  const marker = path.join(home, 'cli-called');
  fs.writeFileSync(path.join(home, 'lark-cli'), '#!' + process.execPath + '\nrequire("fs").writeFileSync(' +
    JSON.stringify(marker) + ',"");process.exit(1)', { mode: 0o700 });
  const script = fileURLToPath(new URL('../dist/cli/daemon-cli.js', import.meta.url));
  const cli = (...args: string[]) => spawnSync(process.execPath, [script, 'feishu', ...args], { env, encoding: 'utf8' });
  const file = path.join(home, '.config/quiteer-loom/secrets/feishu-web.json');
  let visits = 0;
  let authenticated = true;
  const launch = async () => {
    const browser = await launchDocumentBrowser(true);
    const newContext = browser.newContext.bind(browser);
    browser.newContext = async options => {
      const context = await newContext(options);
      await context.route('**/*', async route => {
        const url = new URL(route.request().url());
        if (!['feishu.cn', 'docs.feishu.cn', 'www.feishu.cn', 'todo.feishu.cn'].includes(url.hostname)) return route.abort();
        const auth = (await context.cookies(url.href)).some(c => c.name === 'test_session');
        if (!authenticated || (visits++ > 0 && !auth)) {
          return route.fulfill({ status: 401, body: '请先登录' });
        }
        await context.addCookies([{ name: 'test_session', value: 'private-fixture', domain: '.feishu.cn', path: '/', secure: true },
          { name: 'unrelated', value: 'unrelated', domain: '.example.org', path: '/', secure: true }]);
        if (url.pathname === '/messenger/') return route.fulfill({ contentType: 'text/html; charset=utf-8',
          body: '<nav><a href="/tasks/">任务</a></nav>' });
        if (url.hostname === 'todo.feishu.cn') return route.fulfill({ contentType: 'text/html; charset=utf-8',
          body: '<div class="task-list"><div class="task-item"><span class="task-title">清单任务</span></div></div>' });
        if (url.pathname === '/tasks/') return route.fulfill({ contentType: 'text/html; charset=utf-8',
          body: '<div class="task-list"><div class="task-item"><span class="task-title">验收任务</span></div></div>' });
        if (url.pathname === '/base/demo') return route.fulfill({ contentType: 'text/html; charset=utf-8',
          body: '<table><tr><th>事项</th><th>视图</th></tr><tr><td>联调</td><td>' + url.searchParams.get('view') + '</td></tr></table>' });
        return route.fulfill({ contentType: 'text/html; charset=utf-8',
          body: url.pathname.startsWith('/drive') ? '<main>我的文档库</main>' : '<main>已授权的云文档正文</main>' });
      });
      return context;
    };
    return browser;
  };
  const progress: object[] = [];
  const web = await feishuWeb('login', ['--mode', 'web', '--progress'], launch, event => progress.push(event));
  assert.equal(web && 'authMode' in web && web.authMode, 'web');
  assert.equal(visits, 2);
  assert.doesNotMatch(JSON.stringify(progress), /private-fixture/);
  assert.doesNotMatch(fs.readFileSync(file, 'utf8'), /unrelated/);
  if (process.platform !== 'win32') assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  const status = cli('status');
  assert.equal(JSON.parse(status.stdout).authMode, 'web', status.stderr);
  assert.doesNotMatch(status.stdout, /private-fixture/);
  const args = ['--url', 'https://docs.feishu.cn/docx/demo'];
  const page = await feishuWeb('web-read', args, launch);
  assert.equal(page && 'content' in page && page.content, '已授权的云文档正文');
  const grid = await feishuWeb('web-read', ['--url', 'https://docs.feishu.cn/base/demo?table=tbl1&view=vew2'], launch);
  assert.ok(grid && 'rows' in grid && grid.kind === 'bitable');
  assert.deepEqual(Object.values(grid.rows[0].values), ['联调', 'vew2']);
  const tasks = await feishuWeb('web-tasks', [], launch);
  assert.ok(tasks && 'tasks' in tasks);
  assert.equal(tasks.tasks[0].title, '验收任务');
  const list = await feishuWeb('web-tasks', ['--url', 'https://todo.feishu.cn/'], launch);
  assert.ok(list && 'tasks' in list);
  assert.equal(list.tasks[0].title, '清单任务');
  authenticated = false;
  await assert.rejects(feishuWeb('web-read', args, launch), /失效/);
  assert.equal(JSON.parse(cli('status').stdout).loggedIn, false);
  const bad = cli('web-open', '--url', 'https://feishu.cn.invalid/docx/demo', '--json');
  assert.equal(bad.status, 1);
  assert.equal(JSON.parse(bad.stdout).incomplete, true);
  assert.equal(JSON.parse(cli('logout').stdout).loggedIn, false);
  assert.ok(!fs.existsSync(file));
  assert.ok(!fs.existsSync(marker));
});

test('Feishu pasted grid retains duplicate fields, quoted multiline values and empty cells', () => {
  const grid = parseFeishuGrid('名称\t名称\t状态\r\n"甲\n乙"\t"备注""内容"\t\r\n', '选区');
  assert.deepEqual(grid.fields.map(f => f.label), ['名称', '名称', '状态']);
  assert.ok(grid.fields.every(f => f.type === 'readonly'));
  assert.deepEqual(Object.values(grid.rows[0].values), ['甲\n乙', '备注"内容', '']);
  assert.equal(parseFeishuGrid('第一行\t数据', '选区', []).rows.length, 1);
  assert.throws(() => parseFeishuGrid('"不完整', '选区'), /不完整/);
});
