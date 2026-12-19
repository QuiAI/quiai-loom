export const librarySections = {
  'api-doc': '接口文档',
  mastergo: 'MasterGo',
  other: '其他',
} as const;

export const services = { feishu: '飞书', lanhu: '蓝湖' } as const;
export type Service = keyof typeof services;
const servicePluginIds = { feishu: 'quiteer-plugin-feishu-tables', lanhu: 'lanhu-design' };

export function serviceEnabled(service: Service, plugins: readonly { id: string; enabled: boolean }[]) {
  return plugins.some(plugin => plugin.id === servicePluginIds[service] && plugin.enabled);
}

export type SourceSection = keyof typeof librarySections | Service;
export const sectionLabels = { ...librarySections, ...services };

export const sourceKinds = {
  'api-doc': 'api-doc',
  mastergo: 'mastergo',
  other: 'scenario',
  feishu: 'feishu-table',
  lanhu: 'lanhu',
} as const;

export function sourceSection({ url, kind, pluginId }: { url: string; kind?: string; pluginId?: string }): SourceSection {
  let host = '';
  try { host = new URL(url).hostname.toLowerCase().replace(/\.$/, ''); } catch { /* Keep legacy links accessible by kind. */ }
  if (/(^|\.)(feishu\.cn|larksuite\.com)$/.test(host)) return 'feishu';
  if (/(^|\.)lanhuapp\.com$/.test(host)) return 'lanhu';
  if (kind?.includes('feishu') || pluginId === 'quiteer-plugin-feishu-tables') return 'feishu';
  if (kind === 'lanhu' || pluginId === 'lanhu-design' || pluginId === 'quiteer-plugin-lanhu') return 'lanhu';
  if (kind === 'mastergo' || pluginId === 'quiteer-plugin-mastergo' || /(^|\.)mastergo\.com$/.test(host)) return 'mastergo';
  return kind === 'api-doc' ? 'api-doc' : 'other';
}
