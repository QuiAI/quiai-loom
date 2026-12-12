import type { LoomPluginCategory } from '@shadow/protocol';

export const categories = {
  collaboration: '协作与资料源', 'ai-knowledge': 'AI 接入与知识',
  'dev-diagnostics': '研发诊断与工具', 'dev-ops': '研发运维与安全',
} as const satisfies Record<LoomPluginCategory, string>;

interface CatalogMeta {
  keywords?: string;
  surface: 'tab' | 'detail-only';
  label: string;
  page?: string;
  primaryAction?: string;
}
export const pluginCatalogMeta: Readonly<Record<string, CatalogMeta>> = {
  'quiteer-plugin-feishu-tables': { surface: 'tab', label: '飞书', page: 'feishu-cli', primaryAction: '打开飞书', keywords: '飞书表格 飞书任务 lark-cli' },
  'lanhu-design': { surface: 'tab', label: '蓝湖原型', page: 'sources-lanhu', primaryAction: '查看蓝湖原型' },
  'ai-harness': { surface: 'tab', label: 'AI 接入', page: 'setup', primaryAction: '管理 AI 接入' },
  context7: { surface: 'detail-only', label: 'Context7 依赖文档' },
  'sentry-observability': { surface: 'tab', label: 'Sentry', page: 'sentry-observability', primaryAction: '打开 Sentry', keywords: 'Sentry 异常 可观测性 排障 现场包 发版回归' },
  graphify: { surface: 'detail-only', label: 'Graphify' },
  'frontend-diagnostics': { surface: 'detail-only', label: '前端项目诊断', keywords: '代码诊断' },
  'flutter-dart': { surface: 'detail-only', label: 'Flutter / Dart 调试' },
  dbhub: { surface: 'tab', label: 'DBHub', page: 'dbhub', primaryAction: '打开 DBHub' },
  'web-electron-verify': { surface: 'detail-only', label: 'Web / Electron 验证' },
  'port-radar': { surface: 'detail-only', label: '端口雷达' },
  'git-safety': { surface: 'detail-only', label: 'Git 安全' },
};
export const mountLabels = { tab: '独立专属页', 'detail-only': '后台工具' };
export function metaFor(id: string): CatalogMeta | undefined {
  return pluginCatalogMeta[id];
}
export const ROLE_PRESETS = [
  { id: 'general-product', label: '通用办公 / 产品', plugins: ['quiteer-plugin-feishu-tables', 'lanhu-design'] },
  { id: 'qa-verify', label: '测试验收', plugins: ['quiteer-plugin-feishu-tables', 'lanhu-design', 'web-electron-verify', 'port-radar'] },
  { id: 'frontend', label: '前端开发', plugins: ['frontend-diagnostics', 'port-radar', 'git-safety', 'ai-harness', 'context7', 'lanhu-design', 'sentry-observability'] },
  { id: 'backend-fullstack', label: '后端 / 全栈', plugins: ['frontend-diagnostics', 'dbhub', 'port-radar', 'git-safety', 'ai-harness', 'context7', 'graphify', 'sentry-observability'] },
  { id: 'client-cross', label: '跨端客户端', plugins: ['flutter-dart', 'web-electron-verify', 'port-radar', 'git-safety', 'ai-harness'] },
];
export type RolePreset = typeof ROLE_PRESETS[number];
export function registeredPresetIds(preset: RolePreset, catalog: readonly { id: string }[]): string[] {
  const registered = new Set(catalog.map(plugin => plugin.id));
  return preset.plugins.filter(id => registered.has(id));
}

export function recommendedRole(stack: readonly string[], git = false) {
  const matches = (pattern: RegExp) => stack.some(item => pattern.test(item));
  const id = matches(/^(flutter|dart|tauri|electron)$/i) ? 'client-cross'
    : matches(/^(prisma|drizzle|typeorm|sqlalchemy|sqlite|database-config|postgres)$/i) ? 'backend-fullstack'
    : matches(/^(vue|react|vite|frontend-diagnostics)/i) ? 'frontend'
    : matches(/^playwright$/i) ? 'qa-verify'
    : matches(/^(node|javascript|typescript)$/i) ? 'frontend'
    : git || matches(/^(git|rust|python|java|go)$/i) ? 'backend-fullstack' : undefined;
  return ROLE_PRESETS.find(preset => preset.id === id);
}
