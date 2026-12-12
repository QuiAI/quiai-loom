import { invoke } from '@tauri-apps/api/core';
import { shallowReactive } from 'vue';
import { CURATED_SKILLS, type CuratedSkillEntry } from '../modules/skills-catalog';

export type SkillScope = 'global' | 'project';

// Both entry points can remount while a native operation is still pending.
export const skillJobs = shallowReactive(new Map<string, string>());

export function skillJobKey(root: string, scope: SkillScope, name: string) {
  return JSON.stringify([scope, scope === 'global' ? '' : root, name]);
}
export interface InstalledSkill {
  id: string;
  name: string;
  client: string;
  origin: 'global' | 'repository' | 'shadow';
  scope: SkillScope;
  path: string;
  source: string;
  removable: boolean;
  manageable?: boolean;
  enabled?: boolean;
  link?: boolean;
  dependents?: string[];
  alwaysOnTokens: number;
  triggerTokens: number;
}

const desktop = () => {
  if (typeof window === 'undefined' || !('__TAURI_INTERNALS__' in window)) {
    throw new Error('请在桌面端查看和管理本机技能。');
  }
};

export function skillOrigin(item: InstalledSkill): string {
  if (item.origin === 'repository') return '项目目录';
  if (item.origin === 'shadow') return '项目影子目录';
  return '全局目录';
}

export function skillAccess(item: InstalledSkill): string {
  if (item.origin === 'repository') return '项目文件 · 只读';
  if (item.link) return '客户端链接';
  if (item.removable) return 'Loom 管理';
  if (item.manageable) return '本地技能';
  return item.source ? '内容有变或受保护 · 只读' : '本地技能 · 只读';
}

export function scopeCatalog(scope: SkillScope) {
  return CURATED_SKILLS.filter(item => scope === 'global' || item.source === 'jasnell/node-skills');
}

interface SkillTargets {
  id: string;
  installed: string[];
  occupied: string[];
  missing: string[];
  canInstall: boolean;
}

function isSkillTargets(row: unknown): row is SkillTargets {
  if (!row || typeof row !== 'object') return false;
  const { id, installed, occupied, missing, canInstall } = row as SkillTargets;
  if (typeof id !== 'string' || typeof canInstall !== 'boolean' ||
    ![installed, occupied, missing].every(group => Array.isArray(group) &&
      group.every(client => typeof client === 'string' && client.length > 0))) return false;
  const clients = [...installed, ...occupied, ...missing];
  return clients.length > 0 && new Set(clients).size === clients.length && (!canInstall || missing.length > 0);
}

export async function readSkillCatalog(projectRoot: string, scope: SkillScope) {
  desktop();
  const rows: unknown = JSON.parse(await invoke<string>('list_installed_skills', { projectRoot, catalogScope: scope }));
  const skills = scopeCatalog(scope);
  const invalid = '无法确认技能安装位置，请刷新清单或更新桌面端。';
  if (!Array.isArray(rows) || !rows.every(isSkillTargets) || rows.length !== skills.length) throw new Error(invalid);
  return skills.map(skill => {
    const row = rows.find(entry => entry.id === skill.id);
    if (!row) throw new Error(invalid);
    const { installed, occupied, missing, canInstall } = row;
    const total = installed.length + occupied.length + missing.length;
    let status = '';
    if (installed.length) status = canInstall ? `已安装 ${installed.length}/${total}` : '已安装';
    else if (occupied.length) status = '位置已占用';
    else if (!canInstall) status = '目录受保护';
    let action = '';
    if (canInstall) action = installed.length ? '补装' : occupied.length ? '安装到空位' : '安装';
    return { skill, status, action, installed, occupied, missing };
  });
}

export type CatalogItem = Awaited<ReturnType<typeof readSkillCatalog>>[number];

export function installTarget(item: CatalogItem, scope: SkillScope): string {
  return item.missing.join('、') + (scope === 'project' ? ' · 项目影子目录' : '');
}

export function filterSkills(items: InstalledSkill[], scope: SkillScope, client: string, query: string) {
  const search = query.trim().toLowerCase();
  return items.filter(item => item.scope === scope && (!client || item.client === client) &&
    [item.name, item.client, item.source, item.path, skillOrigin(item)].some(field => field.toLowerCase().includes(search)));
}

export function parseSkills(raw: string): InstalledSkill[] {
  const rows: unknown = JSON.parse(raw);
  if (!Array.isArray(rows) || !rows.every(row => row && typeof row.name === 'string'
    && typeof row.client === 'string' && typeof row.source === 'string' && typeof row.path === 'string'
    && typeof row.id === 'string' && /^[0-9a-f]{64}$/.test(row.id)
    && typeof row.removable === 'boolean' && Number.isFinite(row.alwaysOnTokens) && Number.isFinite(row.triggerTokens)
    && (row.scope === 'global' && row.origin === 'global' ||
      row.scope === 'project' && (row.origin === 'shadow' || row.origin === 'repository' && !row.removable)))) {
    throw new Error('技能清单缺少目录或归属信息，请更新桌面端后重试。');
  }
  return rows;
}

export async function readSkills(projectRoot: string) {
  desktop();
  return parseSkills(await invoke<string>('list_installed_skills', { projectRoot }));
}

export async function installSkill(projectRoot: string, item: CuratedSkillEntry, scope: SkillScope) {
  if ((scope === 'project' && !projectRoot) || !scopeCatalog(scope).some(skill => skill.id === item.id)) {
    throw new Error('此技能不支持当前范围。');
  }
  desktop();
  const result = JSON.parse(await invoke<string>('install_curated_skill', {
    projectRoot, source: item.source, skillFlag: item.skillFlag ?? item.id, globalScope: scope === 'global',
  })) as { installed: boolean; paths: string[]; skipped: string[] };
  if (!result.installed || !result.paths?.length) throw new Error('未确认技能的安装位置，请刷新清单。');
  return result;
}

export async function setSkillEnabled(projectRoot: string, item: InstalledSkill, enabled: boolean) {
  if (!item.manageable || item.origin === 'repository' || (item.scope === 'project' && !projectRoot)) {
    throw new Error('此技能只读。');
  }
  desktop();
  const result = JSON.parse(await invoke<string>('manage_skill', {
    projectRoot, id: item.id, action: enabled ? 'enable' : 'disable',
  }));
  if (result.enabled !== enabled) throw new Error('未确认开关状态，请刷新清单。');
}

export async function removeSkill(projectRoot: string, item: InstalledSkill) {
  if (!(item.removable || item.manageable) || item.origin === 'repository' || (item.scope === 'project' && !projectRoot)) {
    throw new Error('此技能只读。');
  }
  desktop();
  const result = JSON.parse(item.removable
    ? await invoke<string>('uninstall_skill', { projectRoot, skillName: item.id })
    : await invoke<string>('manage_skill', { projectRoot, id: item.id, action: 'detach' }));
  if (result.removed !== 1) throw new Error('未确认移除结果，请刷新清单。');
}
