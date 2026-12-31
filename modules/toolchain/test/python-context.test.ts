import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test, { type TestContext } from 'node:test';
import { inspectProjectContext } from '../src/context/project-context.js';
import { generateRepoMap } from '../src/tools/repo-map.js';

function fixture(t: TestContext) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'loom-python-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.writeFileSync(path.join(root, 'pyproject.toml'), '[project]\nname = "sample"\nrequires-python = ">=3.11"\n');
  return root;
}

test('Python manifest and top-level declarations appear without reading the virtualenv', t => {
  const root = fixture(t);
  const context = inspectProjectContext(root);
  assert.equal(context.projectName, 'sample');
  assert.deepEqual(context.frameworks, ['Python >=3.11']);
  fs.writeFileSync(path.join(root, 'audit.py'),
    'class Audit:\n    def nested(self): pass\nasync def fetch(): pass\ndef run(): pass\n');
  for (const dir of ['venv', '.venv', '__pycache__']) {
    fs.mkdirSync(path.join(root, dir));
    fs.writeFileSync(path.join(root, dir, 'vendor.py'), 'def vendor(): pass');
  }
  const map = generateRepoMap(root).compactText;
  assert.match(map, /audit\.py .*class Audit, fn fetch, fn run/);
  assert.doesNotMatch(map, /nested|vendor/);
});

test('Python and JavaScript coexist without overriding the JS project name', t => {
  const root = fixture(t);
  fs.writeFileSync(path.join(root, 'package.json'), JSON.stringify({ name: 'web', dependencies: { vue: '3' } }));
  const context = inspectProjectContext(root);
  assert.equal(context.projectName, 'web');
  assert.deepEqual(context.frameworks, ['Vue 3', 'Python >=3.11']);
  for (const manifest of ['[project', '[tool.ruff]', '[project]\nname = "unsafe\\nname"']) {
    fs.writeFileSync(path.join(root, 'pyproject.toml'), manifest);
    assert.deepEqual(inspectProjectContext(root).frameworks, ['Vue 3']);
  }
});
