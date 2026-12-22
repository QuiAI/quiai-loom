import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { analyzeFileImpact } from '../src/tools/file-impact.js';
import { checkIpcBridge } from '../src/tools/ipc-bridge.js';

function gitRepo(t: test.TestContext) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'loom-source-scan-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const repo = path.join(root, 'repo');
  fs.mkdirSync(repo);
  const git = (...args: string[]) => execFileSync('git', args, { cwd: repo, encoding: 'utf8', stdio: 'pipe' }).trim();
  git('init', '-q');
  return { repo, git };
}

test('IPC bridge ignores Git-ignored scratch output and keeps deterministic results', t => {
  const { repo, git } = gitRepo(t);
  fs.writeFileSync(path.join(repo, '.gitignore'), '.mastergo/\npublic/apps/\ndist-lab/\n');
  fs.mkdirSync(path.join(repo, 'electron'));
  fs.mkdirSync(path.join(repo, 'src'));
  fs.writeFileSync(path.join(repo, 'electron', 'main.ts'),
    "ipcMain.handle('real-choice', () => undefined);\n#[tauri::command]\nfn other() {}\n");
  fs.writeFileSync(path.join(repo, 'electron', 'preload.cjs'), "ipcRenderer.invoke('real-choice');\n");
  for (const dir of ['.mastergo/verify', 'public/apps/im/assets', 'apps/oa/dist-lab/assets']) {
    fs.mkdirSync(path.join(repo, dir), { recursive: true });
    fs.writeFileSync(path.join(repo, dir, 'preload.cjs'), `ipcRenderer.invoke('ghost-${dir.length}');\n`);
  }
  git('add', '.');
  const first = checkIpcBridge(repo);
  assert.equal(first.matchedCount, 1);
  assert.deepEqual(first.missingInBackend, []);
  assert.deepEqual(first.unusedInFrontend, []);
  assert.equal(first.compactText, 'OK: 1 IPC channels aligned');
  assert.deepEqual(checkIpcBridge(repo), first);
});

test('file impact cache reflects edits and new importers', t => {
  const { repo, git } = gitRepo(t);
  fs.writeFileSync(path.join(repo, 'tsconfig.json'), '{"compilerOptions":{"moduleResolution":"nodenext","module":"nodenext"}}');
  fs.mkdirSync(path.join(repo, 'src'));
  fs.writeFileSync(path.join(repo, 'src', 'value.ts'), 'export const value = 1;\n');
  const caller = path.join(repo, 'src', 'caller.ts');
  fs.writeFileSync(caller, "export { value } from './value.js';\n");
  git('add', '.');
  assert.deepEqual(analyzeFileImpact(repo, 'src/value.ts').importers, ['src/caller.ts']);

  fs.writeFileSync(caller, "export const unrelated = 1;\n");
  fs.utimesSync(caller, new Date(Date.now() + 2000), new Date(Date.now() + 2000));
  assert.deepEqual(analyzeFileImpact(repo, 'src/value.ts').importers, []);

  fs.writeFileSync(caller, "import { value } from './value.js';\nexport const used = value;\n");
  fs.utimesSync(caller, new Date(Date.now() + 4000), new Date(Date.now() + 4000));
  assert.deepEqual(analyzeFileImpact(repo, 'src/value.ts').importers, ['src/caller.ts']);
});
