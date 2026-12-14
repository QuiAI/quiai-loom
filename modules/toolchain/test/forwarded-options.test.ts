import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

test('forwarded CLI options fail before queries and writes, including plugin aliases', t => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'loom-argv-'));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const script = fileURLToPath(new URL('../dist/cli/daemon-cli.js', import.meta.url));
  const run = (...args: string[]) => spawnSync(process.execPath, [script, ...args], {
    cwd: home, encoding: 'utf8', env: { ...process.env, HOME: home, USERPROFILE: home },
  });
  for (const args of [
    ['workspaces', 'list'], ['workspaces', 'add', '.'], ['history', 'list'],
    ['harness', 'status'], ['harness', 'off'], ['feishu', 'status'],
    ['plugin', 'ai-harness', 'harness', 'status'], ['plugin', 'ai-harness', 'setup', 'deepseek'],
  ]) {
    const result = run(...args, '--qa-unknown-option=private', '--json');
    assert.equal(result.status, 2, result.stderr);
    const { ok, code, incomplete, message } = JSON.parse(result.stdout);
    assert.deepEqual({ ok, code, incomplete }, { ok: false, code: 'INVALID_ARGUMENT', incomplete: true });
    assert.match(message, /--qa-unknown-option/);
    assert.doesNotMatch(message, /private/);
  }
  const plain = run('workspaces', 'list', '-z');
  assert.equal(plain.status, 2);
  assert.match(plain.stderr, /未知选项.*-z/);
  assert.deepEqual(fs.readdirSync(home), []);
  assert.deepEqual(JSON.parse(run('workspaces', 'list', '--json').stdout), []);
  assert.equal(JSON.parse(run('harness', 'status', '--json').stdout).enabled, true);
});
