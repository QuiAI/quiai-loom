import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { analyzeWorkspace } from '../src/plugins/workspace-graph.js';

test('workspace graph traces aliased Vue calls across real Git repos, without modifying either tree', t => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'loom-graph-'));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const folders = ['oa-base', 'oa-contacts', 'oa-meeting'].map(name => path.join(home, name));
  const group = { name: '众讯OA', folders };
  const [base, contacts, meeting] = folders;
  const env = { ...process.env, HOME: home, USERPROFILE: home, SHADOW_TOOLCHAIN_CACHE_DIR: path.join(home, 'cache') };
  const git = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, env, encoding: 'utf8' });
  for (const folder of folders) {
    fs.mkdirSync(path.join(folder, 'src'), { recursive: true });
    git(folder, 'init', '-q');
  }
  const write = (dir: string, file: string, text: string) => fs.writeFileSync(path.join(dir, file), text);
  write(base, 'package.json', '{"name":"@oa/base","main":"dist/index.js"}');
  write(base, 'src/index.ts', 'export { getContact as lookup } from "./contacts";');
  write(base, 'src/contacts.ts', '\nexport function getContact() { return 42 }');
  write(contacts, 'package.json', '{"name":"@oa/contacts","dependencies":{"@oa/base":"workspace:*"}}');
  write(contacts, 'src/Pane.vue', `<template><main/></template>
<script setup lang="ts">
import { lookup as load } from "@oa/base"
function openPane() { load() }
function local(load: () => void) { load() }
const identity = <T>(value: T) => value
</script>`);
  write(meeting, 'tsconfig.json', '{"compilerOptions":{"paths":{"@base/*":["../oa-base/src/*"]}}}');
  write(meeting, 'src/page.js', 'import * as api from "@base/contacts";\nexport const schedule = () => api.getContact()');
  write(meeting, 'src/other.ts', 'function getContact() {} getContact()');
  write(base, 'src/global.js', 'function unrelated() {}');
  write(meeting, 'src/standalone.js', 'unrelated()');
  write(contacts, '.gitignore', 'ignored.js\n');
  write(contacts, 'ignored.js', 'import {lookup} from "@oa/base"; lookup()');
  const status = () => folders.map(dir => git(dir, 'status', '--porcelain', '-uall'));
  const before = status();
  const overview = analyzeWorkspace(group, '', true);
  assert.ok(overview.files?.some(file => file.file === 'src/standalone.js'));
  assert.ok(overview.relations.some(edge => edge.kind === 'call' && edge.from.repo !== edge.to.repo));
  const single = analyzeWorkspace({ name: group.name, folders: [base] }, '', true);
  assert.ok(single.relations.some(edge => edge.kind === 'export' && edge.to.file === 'src/contacts.ts'));
  const graph = analyzeWorkspace(group);
  assert.deepEqual(graph.issues, []);
  assert.deepEqual(graph.relations.filter(r => r.kind === 'call').map(({ from, to }) => [from, to]), [
    [{ repo: 1, file: 'src/Pane.vue', line: 4, symbol: 'openPane' }, { repo: 0, file: 'src/contacts.ts', line: 2, symbol: 'getContact' }],
    [{ repo: 2, file: 'src/page.js', line: 2, symbol: 'schedule' }, { repo: 0, file: 'src/contacts.ts', line: 2, symbol: 'getContact' }],
  ]);
  assert.equal(graph.relations.filter(r => r.kind === 'dependency').length, 1);
  assert.equal(graph.relations.filter(r => r.kind === 'import').length, 2);
  const script = fileURLToPath(new URL('../dist/cli/daemon-cli.js', import.meta.url));
  const cli = (args: string[], input?: object) => {
    const reply = spawnSync(process.execPath, [script, ...args], { env, encoding: 'utf8', input: JSON.stringify(input) });
    return { status: reply.status, data: JSON.parse(reply.stdout || '{}'), error: reply.stderr };
  };
  assert.equal(cli(['workspaces', 'folders', 'create', group.name, ...folders]).status, 0);
  const result = cli(['workspaces', 'graph', group.name, 'getContact', '--json']);
  assert.equal(result.status, 0, result.error);
  assert.equal(result.data.result.relations.length, 2);
  assert.deepEqual(cli(['workspaces','graph',group.name,'--overview','--json']).data.result,JSON.parse(JSON.stringify(overview)));
  assert.deepEqual(cli(['history', '--input', '-'], { action: 'workspace-graph', workspace: group }).data, JSON.parse(JSON.stringify(graph)));
  assert.equal(cli(['history', '--input', '-'], { action: 'workspace-graph', workspace: { ...group, folders: [base] } }).status, 1);
  assert.equal(cli(['workspaces', 'run', group.name, 'git-safety', 'snapshot', 'label']).status, 1);
  assert.deepEqual(status(), before);
  write(meeting, 'package.json', '{"name":"@oa/base"}');
  const ambiguous = cli(['workspaces', 'graph', group.name]);
  assert.equal(ambiguous.status, 1);
  assert.equal(ambiguous.data.incomplete, true);
  assert.ok(ambiguous.data.result.issues.some((item: string) => item.includes('@oa/base')));
  assert.ok(!ambiguous.data.result.relations.some((r: any) => r.from.repo === 1));
});

test('a workspace batch keeps the healthy repository result after a missing directory', t => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'loom-run-'));
  const env = { ...process.env, HOME: home, USERPROFILE: home, SHADOW_TOOLCHAIN_CACHE_DIR: path.join(home, 'cache') };
  const script = fileURLToPath(new URL('../dist/cli/daemon-cli.js', import.meta.url));
  const cli = (...args: string[]) => spawnSync(process.execPath, [script, ...args], { env, encoding: 'utf8', timeout: 25000 });
  const folders = ['gone', 'working'].map(name => path.join(home, name));
  t.after(() => {
    cli('stop', '--project', folders[1]);
    fs.rmSync(home, { recursive: true, force: true });
  });
  for (const dir of folders) execFileSync('git', ['init', '-q', dir], { env });
  assert.equal(cli('workspaces', 'folders', 'create', 'demo', ...folders).status, 0);
  fs.renameSync(folders[0], path.join(home, 'moved'));
  const reply = cli('workspaces', 'run', 'demo', 'git-safety', 'doctor', '--json');
  assert.equal(reply.status, 1, reply.stderr);
  const { code, incomplete, result } = JSON.parse(reply.stdout);
  assert.equal(code, 'WORKSPACE_INCOMPLETE');
  assert.equal(incomplete, true);
  assert.deepEqual(result.items.map((row: { ok: boolean }) => row.ok), [false, true]);
});
