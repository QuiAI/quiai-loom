import type { HarnessReport } from '../composables/useShadowBridge';

export function plainText(message: string) {
  if (/PLUGIN_CIRCUIT_OPEN|shadow-check plugin recover/i.test(message)) return '连续调用失败，插件已暂停（可一键恢复）。';
  if (/PLUGIN_STORAGE_ERROR/.test(message)) return '无法读取插件数据，请检查本机存储后重试。';
  if (/\bPLUGIN_[A-Z_]+\b/.test(message)) return '插件操作未完成，请打开插件详情检查配置。';
  return message.replace(/飞书 CLI/g, '飞书组件').replace(/\bIPC\b/g, '本地通信').replace(/\b(?:daemon(?:-cli(?:\.js)?)?|sidecar)\b|守护进程/gi, '本地服务')
    .replace(/\bharness\b/gi, 'AI 工具').replace(/circuit_open|已?熔断/gi, '已暂停（可一键恢复）')
    .replace(/degraded/gi, '部分异常').replace(/not_covered/gi, '暂未纳入检查');
}

export function clientSummary(installed: Record<string, boolean>, report: HarnessReport | null) {
  const detected = Object.keys(installed).filter(id => installed[id]);
  const errors = report?.errors ?? [];
  const problems = (id: string) => errors.filter(message => message.startsWith(id + ' · '));
  const conflicts = detected.filter(id => problems(id).some(message => message.includes('已有个人配置')));
  const verified = detected.filter(id => report?.enabled && report.project && report.agents.includes(id) && !problems(id).length);
  const pending = detected.length - verified.length - conflicts.length;
  const ready = detected.length > 0 && detected.length === verified.length && !errors.length;
  const summary = [
    '已接入 ' + verified.length + ' 个工具',
    conflicts.length && conflicts.length + ' 个保留了你的个人配置',
    pending && pending + ' 个待接入',
  ].filter(Boolean).join('，');
  return { verified, conflicts, problems, ready,
    label: ready || !detected.length ? '重新检查接入' : '一键接入已安装工具',
    summary: !detected.length ? '未发现已初始化的 AI 工具，请先打开工具再检查。' : summary };
}
