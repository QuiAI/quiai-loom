import { pluginIssue, lanhuLocalOnly, lanhuStorageError } from '../../modules/pluginMarketplace';
import type { PluginEntry } from '../../services/pluginMarketplaceApi';

export type PluginDetailView = 'details' | 'config' | 'doctor';

// Only translate standard runtime messages. Preserve any more specific error from the adapter.
const messages = new Map([
  ['npx can fetch Context7 MCP on first use.', '可在插件详情中下载 Context7 运行组件。'],
  ['Install the pinned DBHub version into the runtime directory under this plugin cache.', '未检测到 DBHub，可在插件详情中下载组件。'],
  ['SDK executable not found. Check PATH or flutterBin.', '找不到 SDK 可执行文件，请检查 PATH 或 flutterBin 配置。'],
  ['Plugin invocation failed.', '插件调用失败'],
  ['Native plugin invocation failed.', '本机插件调用失败'],
  ['Plugin invocation timed out.', '插件调用超时'],
  ['Plugin process exited unexpectedly.', '插件进程意外退出'],
  ['Plugin storage error.', '插件存储异常'],
  ['Unsafe plugin cache path.', '插件缓存路径未通过安全检查'],
  ['Plugin runtime adapter could not be loaded.', '无法加载插件运行环境'],
  ['One or more plugin doctor checks failed.', '部分环境体检项未通过'],
  ['Plugin circuit opened.', '连续失败，插件已隔离'],
  ['Plugin circuit reset.', '已重置熔断计数'],
  ['Plugin invocation completed.', '插件调用完成'],
]);

export function pluginMessage(message: string) {
  return messages.get(message) ?? message.replace(/^Graphify (\d+\.\d+\.\d+) with the Leiden backend is required\.$/, '缺少 Graphify $1 或 Leiden，可在插件详情中下载组件。');
}

export function failureReason(plugin: PluginEntry) {
  const reason = plugin.lastError?.message || plugin.statusDetail;
  return reason ? pluginMessage(reason) : undefined;
}

export function marketProblem(plugin: PluginEntry) {
  if (lanhuStorageError(plugin)) return '蓝湖缓存异常，请打开详情核对。';
  if (!plugin.enabled) return;
  const issue = pluginIssue(plugin);
  if (issue?.kind === 'isolated') {
    const failure = plugin.lastTimeout;
    if (plugin.id === 'lanhu-design' && plugin.lastError?.code === 'PLUGIN_TIMEOUT' && failure?.tool === 'catalog:retry-failed') {
      return '重试失败页用时约 ' + Math.max(1, Math.round(failure.durationMs / 1000)) + ' 秒后超时，本地原型仍可查看。';
    }
    if (lanhuLocalOnly(plugin)) return '之前的调用连续失败。仍可查看已保存的目录、正文和截图。';
    return plugin.lastError?.code === 'PLUGIN_TIMEOUT' ? '连续调用失败，最近一次超时。' : '连续调用失败，已暂停调用。';
  }
  if (issue?.kind === 'conflict') return '与已启用的插件冲突，请在详情中核对。';
  if (issue?.kind === 'doctor') {
    const missing = plugin.doctor.filter(check => check.status === 'missing');
    if (plugin.id === 'sentry-observability') return missing.find(c => c.id === 'issues')?.message
      ?? '请在插件详情中核对 Sentry 服务地址、组织和访问令牌。';
    if (plugin.id === 'web-electron-verify' && !missing.length) return '上次体检未通过，可重新检查运行组件。';
    const reason = (missing.find(c => c.id === 'backend') ?? missing[0])?.message;
    if (reason && /[\u4e00-\u9fff]/.test(reason) && ['dbhub', 'context7', 'graphify', 'web-electron-verify'].includes(plugin.id)) return reason;
    if (reason && pluginMessage(reason) !== reason) return pluginMessage(reason);
    return '体检未通过，请在详情中检查依赖和配置。';
  }
  if (plugin.status === 'degraded') return '部分功能受限，请在详情中检查运行环境。';
}

export function recoveryNotice(plugin?: PluginEntry) {
  if (!plugin) return '无法确认解除结果，请刷新运行态。';
  if (plugin.status === 'circuit_open') return '插件仍处于隔离状态，请查看运行日志。';
  if (!plugin.enabled || plugin.status === 'disabled') return '插件已停用，请先核对启用状态。';
  if (plugin.status === 'degraded' || plugin.doctorStatus === 'fail' || plugin.lastError) {
    return '插件仍有异常，请查看体检结果和运行日志。';
  }
  if (plugin.id === 'frontend-diagnostics') return '已解除熔断，请在代码诊断页重新检查并核对结果。';
  return '已允许再次调用，请重试原操作并核对结果。';
}
