import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { readWebGrid } from '../src/cli/feishu-web-grid.js';
import { launchDocumentBrowser } from '../src/tools/document-session.js';

test('Feishu grid in isolated headless Chromium', {
  skip: !process.env.LOOM_TEST_DOCUMENT_BROWSER,
}, async t => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'loom-grid-'));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const original = process.env;
  process.env = { ...original, HOME: home, USERPROFILE: home, TMPDIR: home,
    XDG_CACHE_HOME: home, XDG_CONFIG_HOME: home, SHADOW_TOOLCHAIN_CACHE_DIR: home };
  t.after(() => { process.env = original; });
  const browser = await launchDocumentBrowser(true);
  t.after(() => browser.close());
  const context = await browser.newContext({ acceptDownloads: false, serviceWorkers: 'block' });
  const page = await context.newPage();

  await t.test('semantic table preserves duplicate headers, line breaks and row order', async () => {
    await page.setContent(`<title>清单</title><table hidden><tr><td>隐藏</td></tr></table>
      <table><thead><tr><th>名称</th><th>名称</th><th hidden>隐藏</th></tr></thead>
      <tbody><tr><th scope="row">乙</th><td>"一"<br>二</td><td hidden>隐藏</td></tr>
      <tr><th scope="row">甲</th><td></td></tr></tbody></table>`);
    const result = await readWebGrid(page);
    assert.equal(result.kind, 'bitable');
    assert.equal(result.title, '清单');
    assert.deepEqual(result.fields.map(f => [f.label, f.type]), [['名称', 'readonly'], ['名称', 'readonly']]);
    assert.deepEqual(result.rows.map(r => Object.values(r.values)), [['乙', '"一"\n二'], ['甲', '']]);
  });

  await t.test('visible iframe, readonly virtual ARIA grid and accessible names', async () => {
    await page.setContent(`<iframe hidden srcdoc="<table><tr><td>隐藏</td></tr></table>"></iframe>
      <iframe src="data:text/html,<table><tr><td>other</td></tr></table>"></iframe>
      <iframe srcdoc='<div role="grid" aria-readonly="true" aria-rowcount="20">
        <div role="row"><div role="columnheader">进度</div></div>
        <div role="row" aria-rowindex="9"><span role="gridcell" aria-label="完成"></span></div>
        <div role="row" aria-hidden="true"><span role="gridcell">隐藏</span></div></div>'></iframe>`);
    const result = await readWebGrid(page);
    assert.equal(result.fields[0].label, '进度');
    assert.deepEqual(result.rows.map(r => Object.values(r.values)), [['完成']]);
    assert.match(result.warnings.join(''), /可见/);
  });

  await t.test('only the grid canvas receives shortcuts and event-local copy', async () => {
    await page.setContent(`<canvas id="art"></canvas><div role="grid"><canvas id="sheet"></canvas></div><script>
      window.actions = [];
      Object.defineProperty(navigator, 'clipboard', { get() { actions.push('clipboard'); throw Error(); } });
      for (const type of ['click','input','change','paste','cut','beforeinput']) {
        document.addEventListener(type, () => actions.push(type));
      }
      document.addEventListener('keydown', e => {
        if (e.ctrlKey || e.metaKey) actions.push(e.target.id + ':' + e.key);
      });
      document.addEventListener('copy', e => {
        actions.push(e.target.id + ':copy');
        e.preventDefault();
        e.clipboardData.setData('text/plain', '乙\\t2\\n甲\\t1');
      });
    </script>`);
    const result = await readWebGrid(page);
    assert.deepEqual(await page.evaluate('actions'), ['sheet:a', 'sheet:c', 'sheet:copy']);
    assert.deepEqual(result.rows.map(r => Object.values(r.values)), [['乙', '2'], ['甲', '1']]);
    assert.equal(result.fields[0].label, '列 1');
  });

  await t.test('nested frame headers must match the copy width', async () => {
    await page.setContent('<iframe srcdoc="<iframe></iframe>"></iframe>');
    const nested = page.mainFrame().childFrames()[0].childFrames()[0];
    await nested.setContent(`<div role="grid" aria-rowcount="10">
      <div role="columnheader">记录</div><div role="columnheader">状态</div><canvas></canvas></div>
      <script>document.addEventListener('copy', e => {
        e.preventDefault();
        e.clipboardData.setData('text/plain', '甲\\t完成');
      });</script>`);
    const result = await readWebGrid(page);
    assert.deepEqual(result.fields.map(field => field.label), ['记录', '状态']);
    assert.match(result.warnings.join(''), /可见/);
    await nested.evaluate(() => document.querySelector('[role="columnheader"]')?.remove());
    await assert.rejects(readWebGrid(page), /^Error: 飞书.*列/);
  });

  await t.test('disabled copy button is respected before dispatch', async () => {
    await page.setContent(`<button disabled>复制</button>
      <div role="grid"><canvas onkeydown="document.title='unexpected'"></canvas></div>`);
    await assert.rejects(readWebGrid(page), /^Error: 飞书.*无权/);
    assert.notEqual(await page.title(), 'unexpected');
  });

  await t.test('missing handler, blocked copy, misaligned columns and unauthorized pages', async () => {
    await page.setContent('<main>请先登录飞书</main>');
    await assert.rejects(readWebGrid(page), /会话已失效/);
    await page.setContent('<div role="grid"><canvas></canvas></div>');
    await assert.rejects(readWebGrid(page), /^Error: 飞书.*手动粘贴/);
    await page.setContent('<div role="grid"><canvas oncopy="document.body.append(\'禁止复制\'); return false"></canvas></div>');
    await assert.rejects(readWebGrid(page), /^Error: 飞书.*无权/);
    await page.setContent('<table aria-colcount="2"><tr><td>片段</td></tr></table>');
    await assert.rejects(readWebGrid(page), /^Error: 飞书.*列/);
    await page.setContent('<div>无权访问</div><table><tr><td>内容</td></tr></table>');
    await assert.rejects(readWebGrid(page), /^Error: 飞书.*无权/);
    await page.goto('data:text/html,<table><tr><td>other</td></tr></table>');
    await assert.rejects(readWebGrid(page), /^Error: 飞书/);
    await page.close();
    await assert.rejects(readWebGrid(page), /^Error: 飞书/);
  });
});
