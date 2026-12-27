// Run on the native target after prepare-sidecars.mjs --strict.
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const resources = path.join(root, 'apps/desktop/src-tauri/resources');
const dest = path.join(root, 'dist-cli');
// macOS may expose TMPDIR via /var -> /private/var. Use the physical path for
// the isolated HOME and cache so the real plugin storage guard stays enabled.
const stage = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'loom-cli-package-'));
const target = process.env.TAURI_TARGET_TRIPLE;
const platform = { linux: 'linux', darwin: 'macos', win32: 'windows' }[process.platform];
const windows = process.platform === 'win32';
const name = windows ? 'shadow-check.exe' : 'shadow-check';
const loom = windows ? 'loom.exe' : 'loom';
const revision = process.env.LOOM_CLI_RUNTIME_ID || JSON.parse(fs.readFileSync(path.join(root, 'package.json'))).version;
assert.match(revision, /^[a-zA-Z0-9][a-zA-Z0-9.-]*$/);
assert.ok(platform && target);
const archive = path.join(dest, 'shadow-check-' + platform + '-' + process.arch + (windows ? '.zip' : '.tar.gz'));
try {
  const payload = path.join(stage, 'payload');
  fs.mkdirSync(payload);
  const runtime = path.join(payload, 'quiteer-loom-runtime', revision);
  fs.cpSync(resources, runtime, { recursive: true });
  fs.copyFileSync(path.join(root, 'apps/desktop/src-tauri/binaries', 'shadow-check-' + target + (windows ? '.exe' : '')), path.join(payload, name));
  fs.copyFileSync(path.join(payload, name), path.join(payload, loom));
  fs.mkdirSync(dest, { recursive: true });
  execFileSync('tar', [windows ? '-acf' : '-czf', archive, '-C', payload, name, loom, 'quiteer-loom-runtime']);
  fs.rmSync(payload, { recursive: true });
  const install = path.join(stage, 'extracted CLI');
  fs.mkdirSync(install);
  execFileSync('tar', ['-xf', archive, '-C', install]);
  const home = path.join(stage, 'home');
  const project = path.join(stage, 'empty project');
  fs.mkdirSync(project);
  fs.mkdirSync(path.join(home, '.codex'), { recursive: true });
  const dsh = path.join(home, '.dsh');
  fs.mkdirSync(dsh);
  const env = { ...process.env, HOME: home, USERPROFILE: home, DSH_HOME: dsh, CODEX_HOME: path.join(home,'.codex'),
    XDG_CONFIG_HOME: path.join(home, 'config'), XDG_CACHE_HOME: path.join(home, 'cache'), SHADOW_TOOLCHAIN_CACHE_DIR: path.join(home, 'cache') };
  const run = (bin, args) => spawnSync(bin, args, { env, cwd: project, encoding: 'utf8', timeout: 30_000 });
  const bin = path.join(install, name);
  const cli = (...args) => {
    const result = run(bin, args);
    assert.equal(result.status, 0, result.stderr || String(result.error));
    return JSON.parse(result.stdout);
  };
  assert.deepEqual(cli('workspaces', 'list'), []);
  // Resolve a real cross-directory call using only the extracted runtime.
  const folders = ['client app', 'shared lib'].map(dir => path.join(stage, dir));
  for (const folder of folders) fs.mkdirSync(folder);
  fs.writeFileSync(path.join(folders[0], 'main.ts'),
    'import { lookup } from "@sample/shared"; export function start() { return lookup(); }');
  fs.writeFileSync(path.join(folders[1], 'package.json'), '{"name":"@sample/shared"}');
  fs.writeFileSync(path.join(folders[1], 'index.ts'), 'export function lookup() { return 42; }');
  const created = cli('workspaces', 'folders', 'create', 'sample', ...folders);
  assert.deepEqual(created.result, [{ name: 'sample', folders }]);
  const overview = cli('workspaces', 'graph', 'sample', '--overview', '--json');
  assert.equal(overview.result.files.length, 2);
  const graph = cli('workspaces', 'graph', 'sample', 'lookup', '--json');
  assert.ok(graph.result.relations.some(edge => edge.kind === 'call' && edge.from.repo === 0 && edge.to.repo === 1));
  assert.deepEqual(cli('workspaces', 'list'), []);
  assert.deepEqual(fs.readdirSync(folders[0]), ['main.ts']);
  assert.deepEqual(fs.readdirSync(folders[1]).sort(), ['index.ts', 'package.json']);
  cli('history', 'list');
  const doctor = cli('doctor', '--json');
  assert.equal(doctor.daemonRuntime, true);
  assert.equal(doctor.mcpRuntime, true);
  const pluginHelp = run(path.join(install, loom), ['plugin', 'unknown', '--json']);
  assert.equal(pluginHelp.status, 1, pluginHelp.stderr);
  assert.equal(JSON.parse(pluginHelp.stdout).code, 'INVALID_PLUGIN_REQUEST');
  const setupArgs = ['setup', 'all', '--no-rules', '--json', '--project', project];
  const bare = path.join(stage, name);
  fs.copyFileSync(bin, bare);
  const config = path.join(home, '.codex');
  for (const file of ['config.toml', 'hooks.json']) fs.writeFileSync(path.join(config, file), file === 'hooks.json' ? '{}' : '# personal\n');
  const before = fs.readdirSync(config).map(f => [f, fs.readFileSync(path.join(config, f))]);
  const failed = run(bare, setupArgs);
  assert.equal(failed.status, 1, failed.stderr);
  assert.match(failed.stderr, /shadow-daemon/);
  assert.deepEqual(fs.readdirSync(config).map(f => [f, fs.readFileSync(path.join(config, f))]), before);
  assert.equal(cli(...setupArgs).ok, true);
  const deepseek = ['setup', 'deepseek', '--project', project, '--json'];
  const receipt = cli(...deepseek, '--external-mcp=chrome-devtools');
  assert.ok(receipt.launchCommand);
  const patch = fs.readFileSync(receipt.written[0], 'utf8');
  assert.match(patch, /chrome-devtools/);
  assert.match(patch, /loom/);
  const invalid = run(bin, [...deepseek, '--external-mcp=nonexistent-test-mcp']);
  assert.equal(invalid.status, 1);
  assert.match(invalid.stderr, /nonexistent-test-mcp/);
  assert.equal(fs.readFileSync(receipt.written[0], 'utf8'), patch);
  assert.deepEqual(fs.readdirSync(project), []);
  console.log('Verified standalone archive and missing-runtime preflight:', archive);
} finally {
  fs.rmSync(stage, { recursive: true, force: true });
}
