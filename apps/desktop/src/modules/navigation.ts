export const mainTabs = [
  { id: 'overview', label: '工作台' },
  { id: 'todos', label: '待办' },
  { id: 'library', label: '资料' },
  { id: 'tools', label: '工具' },
  { id: 'cockpit', label: '监控' },
];
export const monitorTabs = [
  { id: 'cockpit', label: 'AI 驾驶舱' },
  { id: 'runtime', label: '服务与插件状态', keywords: '运行态' },
  { id: 'history', label: '操作记录' },
];
export function sectionFor(id: string) {
  if (id === 'feishu-cli' || id.startsWith('sources-')) return 'library';
  if (monitorTabs.some(tab => tab.id === id)) return 'cockpit';
  if (['overview', 'todos', 'library', 'settings', 'workspaces'].includes(id)) return id;
  return 'tools';
}
export const pinLimit = 3;
export function validPins(ids: unknown): string[] {
  return Array.isArray(ids) ? [...new Set(ids.filter(id => typeof id === 'string' && sectionFor(id) === 'tools'))].slice(0, pinLimit) : [];
}
