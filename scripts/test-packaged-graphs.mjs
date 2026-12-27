// Run after prepare-sidecars on each native desktop target. Do not reuse the
// developer's package tools, Graphify installation, settings or indexes.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const runtime = fileURLToPath(new URL('../apps/desktop/src-tauri/resources/toolchain/', import.meta.url));
const node = path.join(runtime, 'bin', process.platform === 'win32' ? 'node.exe' : 'node');
const home = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'loom-graphs-'));
const project = path.join(home, 'sample project');
const env = { ...process.env, HOME: home, USERPROFILE: home, SHADOW_TOOLCHAIN_CACHE_DIR: path.join(home, 'cache'),
  UV_TOOL_DIR: path.join(home, 'empty'), QUITEER_GRAPHIFY_PYTHON: path.join(home, 'missing-python') };
delete env.QUITEER_CODEGRAPH_CLI;
try {
  fs.mkdirSync(project);
  execFileSync('git', ['init', '-q'], { cwd: project, env });
  fs.writeFileSync(path.join(project, 'sample.ts'), 'export function entry(){ return load(); }\nexport function load(){return 1;}\n');
  const before = fs.readdirSync(project);
  for (const id of ['graphify', 'codegraph']) {
    // The installer already aborts stalled streams after 2 minutes and bounds
    // each install to 1 hour. Allow it to report the error and clean up first.
    console.log(id, process.platform, process.arch, 'installing in a clean profile');
    const stdout = execFileSync(node, [path.join(runtime, 'dist/cli/daemon-cli.js'),
      'plugin', 'resources', 'install', id, '--json'], { cwd: home, env, encoding: 'utf8', timeout: 61 * 60_000 });
    assert.equal(JSON.parse(stdout).ok, true);
    const cwd = path.join(home, 'cache', 'sample', 'plugins', id);
    fs.mkdirSync(cwd, { recursive: true });
    const invoke = (...args) => JSON.parse(execFileSync(node, [
      path.join(runtime, '..', 'plugins', id, 'src', 'cli.mjs'), ...args, '--project', project,
    ], { cwd, env: { ...env, QUITEER_PLUGIN_CACHE_DIR: cwd }, encoding: 'utf8', timeout: 120_000 }));
    const checks = invoke('doctor', '--checks');
    assert.ok(checks.length >= 2 && checks.every(check => check.status === 'pass'), JSON.stringify(checks));
    const build = invoke('build');
    if (id === 'graphify') {
      assert.ok(build.result.nodes > 0);
      assert.ok(invoke('god-nodes').result.length > 0);
    } else {
      assert.ok(build.nodeCount > 0);
      assert.ok(invoke('callers', 'load').items.some(item => item.name === 'entry'));
    }
    assert.deepEqual(fs.readdirSync(project), before);
    console.log(id, process.platform, process.arch, 'install, doctor, build and query passed');
  }
} finally {
  fs.rmSync(home, { recursive: true, force: true, maxRetries: 3 });
}
