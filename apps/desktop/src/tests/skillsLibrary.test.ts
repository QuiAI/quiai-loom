import assert from 'node:assert/strict';
import test from 'node:test';
import { CURATED_SKILLS } from '../modules/skills-catalog';
import {
  filterSkills, installSkill, parseSkills, readSkillCatalog, readSkills, removeSkill, scopeCatalog, skillAccess,
  type InstalledSkill, type SkillScope,
} from '../services/skillsLibrary';

const globalCopy: InstalledSkill = {
  id: '1'.repeat(64), name: 'node-test-runner', origin: 'global', scope: 'global',
  client: 'Claude Code', source: 'jasnell/node-skills', path: '/home/dev/.claude/skills/node-test-runner',
  removable: true, alwaysOnTokens: 10, triggerTokens: 100,
};
const personal: InstalledSkill = {
  ...globalCopy, id: '2'.repeat(64), client: 'Codex', source: '', removable: false,
  path: '/home/dev/.codex/skills/node-test-runner',
};
const project: InstalledSkill = {
  ...personal, id: '3'.repeat(64), origin: 'repository', scope: 'project', path: '/repo/.codex/skills/node-test-runner',
};
const shadow: InstalledSkill = {
  ...globalCopy, id: '4'.repeat(64), origin: 'shadow', scope: 'project', path: '/cache/project/.claude/skills/node-test-runner',
};

test('skill filters keep separate copies and never infer ownership from the name', () => {
  const rows = parseSkills(JSON.stringify([globalCopy, personal, project, shadow]));
  assert.deepEqual(filterSkills(rows, 'global', '', 'node-test'), [globalCopy, personal]);
  assert.deepEqual(filterSkills(rows, 'global', 'Codex', ''), [personal]);
  assert.deepEqual(filterSkills(rows, 'project', '', '影子目录'), [shadow]);
  assert.deepEqual(filterSkills(rows, 'project', '', '/repo/'), [project]);
  assert.match(skillAccess(project), /只读/);
  assert.match(skillAccess(personal), /只读/);
  assert.throws(() => parseSkills(JSON.stringify([{ name: 'node-test-runner' }])));
  assert.throws(() => parseSkills(JSON.stringify([{ ...project, removable: true }])));
});

test('missing desktop integration does not simulate a successful read or mutation', async () => {
  assert.equal(scopeCatalog('global').length, CURATED_SKILLS.length);
  assert.deepEqual(scopeCatalog('project').map(s => s.id), ['node-experimental-check', 'node-test-runner']);
  await assert.rejects(readSkills(''), /桌面端/);
  await assert.rejects(readSkillCatalog('', 'global'), /桌面端/);
  await assert.rejects(removeSkill('', personal), /只读/);
  await assert.rejects(removeSkill('', shadow), /只读/);
  await assert.rejects(removeSkill('/repo', { ...project, removable: true }), /只读/);
  await assert.rejects(installSkill('/repo', CURATED_SKILLS[0], 'project'), /不支持/);
  await assert.rejects(installSkill('', scopeCatalog('project')[0], 'project'), /不支持/);
});

function catalogRows(scope: SkillScope) {
  return scopeCatalog(scope).map(({ id }) => ({
    id, installed: [] as string[], occupied: [] as string[], missing: ['Claude Code'], canInstall: true,
  }));
}

test('catalog actions reflect actual destinations on refresh and scope change, including unmanaged copies', async t => {
  const original = Object.getOwnPropertyDescriptor(globalThis, 'window');
  t.after(() => {
    if (original) Object.defineProperty(globalThis, 'window', original);
    else Reflect.deleteProperty(globalThis, 'window');
  });
  const globalRows = catalogRows('global');
  const projectRows = catalogRows('project');
  Object.assign(globalRows[0], {
    installed: ['Codex', 'Claude Code', 'Gemini 配置'], missing: [], canInstall: false,
  });
  Object.assign(globalRows[1], { occupied: ['Claude Code'], missing: [], canInstall: false });
  Object.assign(globalRows[2], { installed: ['Claude Code'], missing: [], canInstall: false });
  const calls: unknown[] = [];
  const invoke = async (command: string, args: Record<string, unknown>) => {
    calls.push([command, args]);
    return JSON.stringify(args.catalogScope === 'project' ? projectRows : globalRows);
  };
  Object.defineProperty(globalThis, 'window', { value: { __TAURI_INTERNALS__: { invoke } }, configurable: true });

  const [builtin, occupied, node] = await readSkillCatalog('', 'global');
  assert.equal(builtin.skill.id, 'quiteer-shadow');
  assert.equal(builtin.status, '已安装');
  assert.equal(builtin.action, '');
  assert.equal(occupied.status, '位置已占用');
  assert.equal(occupied.action, '');
  assert.equal(node.action, '');
  const projectNode = (await readSkillCatalog('/repo', 'project'))[1];
  assert.equal(projectNode.skill.id, node.skill.id);
  assert.equal(projectNode.action, '安装');
  assert.deepEqual(calls, [
    ['list_installed_skills', { projectRoot: '', catalogScope: 'global' }],
    ['list_installed_skills', { projectRoot: '/repo', catalogScope: 'project' }],
  ]);

  Object.assign(globalRows[0], { installed: ['Codex'], missing: ['Claude Code', 'Gemini 配置'], canInstall: true });
  const [partial] = await readSkillCatalog('', 'global');
  assert.equal(partial.status, '已安装 1/3');
  assert.equal(partial.action, '补装');
  assert.deepEqual(partial.missing, ['Claude Code', 'Gemini 配置']);
  globalRows[0].canInstall = false;
  const [protectedCopy] = await readSkillCatalog('', 'global');
  assert.equal(protectedCopy.status, '已安装');
  assert.equal(protectedCopy.action, '');
  assert.deepEqual(protectedCopy.installed, ['Codex']);
  globalRows[0].missing = ['Codex'];
  await assert.rejects(readSkillCatalog('', 'global'), /无法确认/);
  globalRows.length = 0;
  await assert.rejects(readSkillCatalog('', 'global'), /无法确认/);
});

test('global operations work without a project and removal transmits only a single installation ID', async t => {
  const calls: unknown[] = [];
  const original = Object.getOwnPropertyDescriptor(globalThis, 'window');
  t.after(() => {
    if (original) Object.defineProperty(globalThis, 'window', original);
    else Reflect.deleteProperty(globalThis, 'window');
  });
  const invoke = async (cmd: string, args: Record<string, unknown>) => {
    calls.push([cmd, args]);
    if (cmd === 'list_installed_skills') return JSON.stringify([globalCopy, personal]);
    if (cmd === 'install_curated_skill') return JSON.stringify({ installed: true, paths: [globalCopy.path], skipped: [] });
    return JSON.stringify({ removed: 1 });
  };
  Object.defineProperty(globalThis, 'window', { value: { __TAURI_INTERNALS__: { invoke } }, configurable: true });
  assert.deepEqual(await readSkills(''), [globalCopy, personal]);
  const skill = scopeCatalog('project')[1];
  await installSkill('', skill, 'global');
  await installSkill('/repo', skill, 'project');
  await removeSkill('', globalCopy);
  assert.deepEqual(calls, [
    ['list_installed_skills', { projectRoot: '' }],
    ['install_curated_skill', { projectRoot: '', source: skill.source, skillFlag: skill.id, globalScope: true }],
    ['install_curated_skill', { projectRoot: '/repo', source: skill.source, skillFlag: skill.id, globalScope: false }],
    ['uninstall_skill', { projectRoot: '', skillName: globalCopy.id }],
  ]);
});
