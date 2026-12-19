// Exercise the shipped Node, manifests, IPC and adapters with no user settings.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const resources = process.argv[2] ? path.resolve(process.argv[2])
  : fileURLToPath(new URL('../apps/desktop/src-tauri/resources/', import.meta.url));
const node = path.join(resources, 'toolchain/bin', process.platform === 'win32' ? 'node.exe' : 'node');
const cli = path.join(resources, 'toolchain/dist/cli/daemon-cli.js');
const home = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'loom-plugins-'));
const project = path.join(home, 'sample project');
const { PATH, SystemRoot, ComSpec, PATHEXT, HTTPS_PROXY, HTTP_PROXY, NO_PROXY } = process.env;
const env = { PATH, SystemRoot, ComSpec, PATHEXT, HTTPS_PROXY, HTTP_PROXY, NO_PROXY, HOME: home, USERPROFILE: home,
  APPDATA: home, LOCALAPPDATA: home, SHADOW_TOOLCHAIN_CACHE_DIR: path.join(home, 'cache') };
const expected = ['ai-harness', 'codegraph', 'context7', 'dbhub', 'flutter-dart', 'frontend-lint', 'frontend-typecheck',
  'git-safety', 'graphify', 'lanhu-design', 'port-radar', 'quiteer-pilot', 'quiteer-plugin-feishu-tables',
  'sentry-observability', 'web-electron-verify'];
const run = (...args) => spawnSync(node, [cli, ...args], { cwd: project, env, encoding: 'utf8', timeout: 600_000 });
function plugin(...args) {
  const r = run('plugin', ...args, ...(args[0] === 'resources' ? [] : ['--project', project]), '--json');
  assert.ok(r.stdout, r.error?.message || r.stderr);
  const value = JSON.parse(r.stdout);
  if (!value.ok) assert.ok(args[0] === 'doctor' && value.code === 'PLUGIN_DOCTOR_FAILED' && value.incomplete,
    args.join(' ') + ' ' + JSON.stringify(value));
  assert.equal(r.status, value.ok ? 0 : 1);
  return value.result ?? value.doctor;
}
function doctor(id) {
  const { checks, status } = plugin('doctor', id);
  assert.ok(checks?.length, id);
  console.log(id, status, checks.filter(c => c.status !== 'pass').map(c => c.key).join(' '));
  return checks;
}
try {
  fs.mkdirSync(project);
  fs.writeFileSync(path.join(project, 'package.json'), '{"name":"sample","dependencies":{"vue":"3.5.0"}}');
  fs.writeFileSync(path.join(project, 'tsconfig.json'), '{}');
  fs.writeFileSync(path.join(project, 'sample.ts'), 'export const ok = true;');
  const before = fs.readdirSync(project);
  const list = plugin('list');
  assert.deepEqual(list.map(item => item.manifest.id).sort(), expected);
  for (const id of expected) doctor(id);
  const status = () => plugin('status').plugins;
  assert.ok(status().every(p => !p.consecutiveFailures));
  const pilot = 'quiteer-pilot';
  const enabled = plugin('enable', pilot);
  assert.equal(enabled.enabled, true);
  assert.ok(enabled.doctor.checks.some(check => check.key === 'qpilot-binary'));
  assert.equal(plugin('list').find(p => p.manifest.id === pilot).doctor.status, enabled.doctor.status);
  const counter = path.join(home, '.config/quiteer-loom/plugin-settings', path.basename(path.dirname(path.dirname(
    status().find(p => p.id === pilot).cachePath))), pilot + '.failures');
  fs.writeFileSync(counter, '3');
  doctor(pilot);
  assert.ok(plugin('list').find(p => p.manifest.id === pilot).circuitOpen);
  const recovered = run('plugin', 'recover', pilot, '--project', project, '--json');
  const reply = JSON.parse(recovered.stdout);
  assert.ok(reply.ok || reply.code === 'PLUGIN_DOCTOR_FAILED');
  assert.equal(fs.readFileSync(counter, 'utf8').trim(), '0');
  for (const [id, keys] of [['context7', ['mcp']], ['dbhub', ['dbhub']],
    ['web-electron-verify', ['playwright-cli', 'chrome-devtools-mcp']]]) {
    plugin('resources', 'install', id);
    const checks = doctor(id);
    for (const key of keys) assert.equal(checks.find(c => c.key === key)?.status, 'pass', id + ' ' + key);
  }
  // Never upgrade a developer's existing PATH installation from a smoke test.
  if (doctor(pilot).some(c => c.key === 'qpilot-binary' && c.status === 'fail')) plugin(pilot, 'upgrade');
  assert.equal(doctor(pilot).find(c => c.key === 'qpilot-binary')?.status, 'pass');
  assert.deepEqual(fs.readdirSync(project), before);
} finally {
  run('stop', '--project', project);
  fs.rmSync(home, { recursive: true, force: true, maxRetries: 5 });
}
