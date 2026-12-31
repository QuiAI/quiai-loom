import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test, { type TestContext } from 'node:test';
import { inspectProjectContext } from '../src/context/project-context.js';
import { generateRepoMap } from '../src/tools/repo-map.js';
import { analyzeFileImpact } from '../src/tools/file-impact.js';

function fixture(t: TestContext) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'loom-python-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.writeFileSync(path.join(root, 'pyproject.toml'), '[project]\nname = "sample"\nrequires-python = ">=3.11"\n');
  return root;
}

test('Python impact finds namespace packages, aliases, relative and multiline imports without running source', t => {
  const root = fixture(t);
  for (const [file, text] of Object.entries({
    'backend/echo/worker.py': 'raise RuntimeError()\nclass Worker: pass\nasync def sync(): pass\nVALUE: int = 1\ndef _internal(): pass',
    'backend/echo/app.py': 'from . import worker as local',
    'backend/views/view.py': 'from ..echo.worker import sync',
    'tests/test_sync.py': 'from backend.echo import (\n worker as w,\n)\nimport backend.echo.worker',
    'service.py': 'def main():\n import os, backend.echo.worker as w',
    'other/worker.py': '# import backend.echo.worker\ntext = "from backend.echo import worker"',
    'other/app.py': 'from . import worker',
    'venv/other.py': 'import backend.echo.worker',
    'web.ts': "import x from '@/missing'",
  })) {
    fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    fs.writeFileSync(path.join(root, file), text);
  }
  const result = analyzeFileImpact(root, 'backend/echo/worker.py');
  assert.deepEqual(result.exports, ['VALUE', 'Worker', 'sync']);
  assert.deepEqual(result.importers, ['backend/echo/app.py', 'backend/views/view.py', 'service.py', 'tests/test_sync.py']);
  assert.equal(result.incomplete, false);
  assert.equal(fs.existsSync(path.join(root, 'backend/echo/__pycache__')), false);
});

test('Python src layout reports parse gaps, missing targets and fresh edits', t => {
  const root = fixture(t);
  fs.mkdirSync(path.join(root, 'src/pkg'), { recursive: true });
  fs.writeFileSync(path.join(root, 'src/pkg/mod.py'), 'def run(): pass');
  fs.writeFileSync(path.join(root, 'broken.py'), 'def bad(:');
  fs.writeFileSync(path.join(root, 'client.py'), 'from pkg.mod import run');
  const result = analyzeFileImpact(root, 'src/pkg/mod.py');
  assert.deepEqual(result.importers, ['client.py']);
  assert.equal(result.incomplete, true);
  assert.deepEqual(result.unresolvedAliases, ['broken.py']);
  fs.writeFileSync(path.join(root, 'client.py'), 'pass');
  assert.deepEqual(analyzeFileImpact(root, 'src/pkg/mod.py').importers, []);
  assert.equal(analyzeFileImpact(root, '../external.py').incomplete, true);
});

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
