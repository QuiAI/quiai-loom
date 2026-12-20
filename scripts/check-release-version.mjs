// Run from the repository root, optionally with the pushed tag.
import assert from 'node:assert/strict';
import { appendFileSync, readFileSync } from 'node:fs';

const read = file => readFileSync(file, 'utf8');
const json = file => JSON.parse(read(file));
const { version } = json('package.json');
const tag = 'v' + version;
assert.match(tag, /^v\d+\.\d+\.\d+(-rc\.[1-9]\d*)?$/);
if (process.argv[2]) assert.equal(process.argv[2], tag, 'Tag does not match package.json');
const rc = version.includes('-rc.');
const lock = json('package-lock.json');
assert.equal(lock.version, version, 'package-lock.json');
for (const dir of ['', 'apps/desktop', 'apps/docs', 'modules/toolchain', 'packages/protocol']) {
  const file = dir ? dir + '/package.json' : 'package.json';
  for (const pkg of [json(file), lock.packages[dir]]) {
    assert.equal(pkg.version, version, file);
    if (pkg.dependencies?.['@quiai/loom-protocol']) assert.equal(pkg.dependencies['@quiai/loom-protocol'], version, file);
  }
}
assert.equal(json('apps/desktop/src-tauri/tauri.conf.json').version, version, 'Tauri');
const cargo = read('Cargo.lock').split('[[package]]');
for (const dir of ['apps/desktop/src-tauri', 'crates/shadow-check', 'crates/shadow-core', 'plugins/git-safety', 'plugins/port-radar']) {
  const manifest = read(dir + '/Cargo.toml');
  const name = manifest.match(/^name = "(.+)"$/m)[1];
  assert.equal(manifest.match(/^version = "(.+)"$/m)[1], version, dir);
  assert.ok(cargo.some(entry => entry.includes('name = "' + name + '"') && entry.includes('version = "' + version + '"')), name);
}
console.log(tag, rc ? 'pre-release' : 'stable');
if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, 'tag=' + tag + '\nrc=' + rc + '\n');
