import { invoke } from '@tauri-apps/api/core';

export type SkillScope = 'global' | 'project';

export interface CuratedSkillEntry {
  id: string;
  name: string;
  author: string;
  trustBadge: '内置原生' | '官方认证' | '核心作者';
  tokenFootprint: '极低' | '低' | '中';
  description: string;
  repoUrl: string;
  source: string;
  skillFlag?: string;
  installCommand: string;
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

export interface SkillTargets {
  id: string;
  installed: string[];
  occupied: string[];
  missing: string[];
  canInstall: boolean;
}

export interface CatalogItem {
  skill: CuratedSkillEntry;
  status: string;
  action: string;
  installed: string[];
  occupied: string[];
  missing: string[];
  canInstall: boolean;
}

export const CURATED_SKILLS: CuratedSkillEntry[] = [
  {
    id: 'quiteer-shadow',
    name: 'QuiAI Loom 工作流',
    author: 'QuiAI Loom',
    trustBadge: '内置原生',
    tokenFootprint: '极低',
    description: '让 AI 通过 QuiAI Loom 了解项目结构，按需查询项目上下文、图谱与安全快照，所有数据保存在项目之外。',
    repoUrl: 'https://github.com/QuiAI/quiai-loom',
    source: 'builtin:quiteer-shadow',
    installCommand: '内置直写用户全局 ~/.codex & ~/.gemini & ~/.claude skills',
  },
  {
    id: 'node-experimental-check',
    name: 'Node.js · 新 API 可用性检查',
    author: 'James Snell',
    trustBadge: '核心作者',
    tokenFootprint: '低',
    description: '在 Claude Code 中核对部署环境的 Node.js 版本，用随技能提供的探测脚本确认新 API 和启动参数可用。',
    repoUrl: 'https://github.com/jasnell/node-skills',
    source: 'jasnell/node-skills',
    skillFlag: 'node-experimental-check',
    installCommand: 'npx --yes skills add jasnell/node-skills --skill node-experimental-check --agent claude-code -g -y',
  },
  {
    id: 'node-test-runner',
    name: 'Node.js · 原生测试运行器',
    author: 'James Snell',
    trustBadge: '核心作者',
    tokenFootprint: '低',
    description: '在 Claude Code 中按项目的 Node.js 版本使用 node:test 的测试过滤、失败重跑和模拟断言等能力。',
    repoUrl: 'https://github.com/jasnell/node-skills',
    source: 'jasnell/node-skills',
    skillFlag: 'node-test-runner',
    installCommand: 'npx --yes skills add jasnell/node-skills --skill node-test-runner --agent claude-code -g -y',
  },
  {
    id: 'vue-best-practices',
    name: 'Vue 3 Best Practices',
    author: 'vuejs-ai',
    trustBadge: '官方认证',
    tokenFootprint: '低',
    description: 'Vue 3 + Composition API + <script setup> + TypeScript 最佳实践，防止 AI 退回过时写法。',
    repoUrl: 'https://github.com/vuejs-ai/skills',
    source: 'vuejs-ai/skills',
    installCommand: 'npx skills add vuejs-ai/skills -g -y',
  },
  {
    id: 'antfu-vue',
    name: 'Anthony Fu · Vue / Vite',
    author: 'antfu',
    trustBadge: '核心作者',
    tokenFootprint: '低',
    description: 'Vue / Vite 核心成员维护的现代 Vue 3.5 与工具链工程实践，代码风格克制干净。',
    repoUrl: 'https://github.com/antfu/skills',
    source: 'antfu/skills',
    skillFlag: 'vue',
    installCommand: 'npx skills add antfu/skills --skill vue -g -y',
  },
  {
    id: 'modern-web-guidance',
    name: 'Modern Web Guidance',
    author: 'Google Chrome',
    trustBadge: '官方认证',
    tokenFootprint: '低',
    description: 'Chrome 团队维护的现代 Web 平台基线规范（CSS 布局、Web API、无障碍与性能），经 Token 精简评估。',
    repoUrl: 'https://github.com/googlechrome/modern-web-guidance',
    source: 'GoogleChrome/modern-web-guidance',
    installCommand: 'npx skills add GoogleChrome/modern-web-guidance -g -y',
  },
  {
    id: 'chrome-devtools',
    name: 'Chrome DevTools Skill',
    author: 'Google Chrome',
    trustBadge: '官方认证',
    tokenFootprint: '极低',
    description: '配合 Chrome DevTools MCP 使用，指导 Agent 高效排查页面 Console 报错、DOM 与网络请求。',
    repoUrl: 'https://github.com/ChromeDevTools/chrome-devtools-mcp',
    source: 'ChromeDevTools/chrome-devtools-mcp',
    skillFlag: 'chrome-devtools',
    installCommand: 'npx skills add ChromeDevTools/chrome-devtools-mcp --skill chrome-devtools -g -y',
  },
  {
    id: 'playwright-cli',
    name: 'Playwright CLI E2E',
    author: 'Microsoft',
    trustBadge: '官方认证',
    tokenFootprint: '低',
    description: '微软官方 Playwright CLI Skill，让 Codex / 反重力改完前端界面后自动跑回归验证。',
    repoUrl: 'https://github.com/microsoft/playwright-cli',
    source: 'microsoft/playwright-cli',
    skillFlag: 'playwright-cli',
    installCommand: 'npx skills add microsoft/playwright-cli --skill playwright-cli -g -y',
  },
  {
    id: 'web-design-guidelines',
    name: 'Vercel Web Design Guidelines',
    author: 'Vercel',
    trustBadge: '官方认证',
    tokenFootprint: '低',
    description: '按 Vercel Web Interface Guidelines 检查前端代码的可访问性和交互设计。',
    repoUrl: 'https://github.com/vercel-labs/agent-skills',
    source: 'vercel-labs/agent-skills',
    skillFlag: 'web-design-guidelines',
    installCommand: 'npx skills add vercel-labs/agent-skills --skill web-design-guidelines -g -y',
  },
];

function ensureDesktop() {
  if (typeof window === 'undefined' || !('__TAURI_INTERNALS__' in window)) {
    throw new Error('请在 QuiAI Loom 桌面端查看和管理本机技能。');
  }
}

export function skillOriginLabel(item: InstalledSkill): string {
  if (item.origin === 'repository') return '项目目录';
  if (item.origin === 'shadow') return '项目影子目录';
  return '全局目录';
}

export function skillAccessLabel(item: InstalledSkill): string {
  if (item.origin === 'repository') return '项目文件 · 只读';
  if (item.link) return '客户端链接';
  if (item.removable) return 'Loom 管理';
  if (item.manageable) return '本地技能';
  return item.source ? '内容有变或受保护 · 只读' : '本地技能 · 只读';
}

export function scopeCatalog(scope: SkillScope): CuratedSkillEntry[] {
  return CURATED_SKILLS.filter((item) => scope === 'global' || item.source === 'jasnell/node-skills');
}

export const skillsBridge = {
  async readSkills(projectRoot: string): Promise<InstalledSkill[]> {
    ensureDesktop();
    const raw = await invoke<string>('list_installed_skills', { projectRoot });
    const rows = JSON.parse(raw);
    if (!Array.isArray(rows)) throw new Error('技能清单格式无效，请刷新重试。');
    return rows as InstalledSkill[];
  },

  async readCatalog(projectRoot: string, scope: SkillScope): Promise<CatalogItem[]> {
    ensureDesktop();
    const raw = await invoke<string>('list_installed_skills', { projectRoot, catalogScope: scope });
    const rows = JSON.parse(raw) as SkillTargets[];
    const skills = scopeCatalog(scope);
    if (!Array.isArray(rows)) throw new Error('无法确认技能安装位置，请刷新清单。');
    return skills.map((skill) => {
      const row = rows.find((entry) => entry.id === skill.id);
      const installed = row?.installed ?? [];
      const occupied = row?.occupied ?? [];
      const missing = row?.missing ?? [];
      const canInstall = Boolean(row?.canInstall);
      const total = installed.length + occupied.length + missing.length;
      let status = '';
      if (installed.length) status = canInstall ? `已安装 ${installed.length}/${total}` : '已安装';
      else if (occupied.length) status = '位置已占用';
      else if (!canInstall) status = '目录受保护';
      else status = '未安装';
      let action = '';
      if (canInstall) action = installed.length ? '补装' : occupied.length ? '安装到空位' : '安装';
      return { skill, status, action, installed, occupied, missing, canInstall };
    });
  },

  async install(projectRoot: string, item: CuratedSkillEntry, scope: SkillScope) {
    if (scope === 'project' && !projectRoot) {
      throw new Error('请先在 AI 接管插件详情页配置目录后再安装项目级技能。');
    }
    ensureDesktop();
    const raw = await invoke<string>('install_curated_skill', {
      projectRoot,
      source: item.source,
      skillFlag: item.skillFlag ?? item.id,
      globalScope: scope === 'global',
    });
    const result = JSON.parse(raw) as { installed?: boolean; paths?: string[]; skipped?: string[] };
    if (!result.installed || !result.paths?.length) {
      throw new Error('未确认技能的安装位置，请刷新清单。');
    }
    return result;
  },

  async setEnabled(projectRoot: string, item: InstalledSkill, enabled: boolean) {
    if (!item.manageable || item.origin === 'repository') {
      throw new Error('此技能只读，无法切换启停状态。');
    }
    ensureDesktop();
    const raw = await invoke<string>('manage_skill', {
      projectRoot,
      id: item.id,
      action: enabled ? 'enable' : 'disable',
    });
    const result = JSON.parse(raw) as { enabled?: boolean };
    if (result.enabled !== enabled) throw new Error('未确认开关状态，请刷新清单。');
  },

  async remove(projectRoot: string, item: InstalledSkill) {
    if (!(item.removable || item.manageable) || item.origin === 'repository') {
      throw new Error('此技能只读，无法移除。');
    }
    ensureDesktop();
    const raw = item.removable
      ? await invoke<string>('uninstall_skill', { projectRoot, skillName: item.id })
      : await invoke<string>('manage_skill', { projectRoot, id: item.id, action: 'detach' });
    const result = JSON.parse(raw) as { removed?: number };
    if (result.removed !== 1) throw new Error('未确认移除结果，请刷新清单。');
  },
};
