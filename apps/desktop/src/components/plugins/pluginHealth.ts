import { plainText } from '../../modules/desktopFeedback';
import { pluginIssue, lanhuLocalOnly, lanhuStorageError } from '../../modules/pluginMarketplace';
import type { PluginEntry } from '../../services/pluginMarketplaceApi';

export type PluginDetailView = 'details' | 'config' | 'doctor';

// Only translate standard runtime messages. Preserve any more specific error from the adapter.
const messages = new Map([
  ['npx can fetch Context7 MCP on first use.', '可在插件详情中下载 Context7 运行组件。'],
  ['Install the pinned DBHub version into the runtime directory under this plugin cache.', '未检测到 DBHub，可在插件详情中下载组件。'],
  ['SDK executable not found. Check PATH or flutterBin.', '找不到 Flutter，请在可选设置中指定安装位置。'],
  ['Plugin invocation failed.', '插件调用失败'],
  ['Native plugin invocation failed.', '本机插件调用失败'],
  ['Plugin invocation timed out.', '插件调用超时'],
  ['Plugin process exited unexpectedly.', '插件进程意外退出'],
  ['Plugin storage error.', '插件存储异常'],
  ['Unsafe plugin cache path.', '插件缓存路径未通过安全检查'],
  ['Plugin runtime adapter could not be loaded.', '无法加载插件运行环境'],
  ['One or more plugin doctor checks failed.', '部分环境体检项未通过'],
  ['Plugin circuit opened.', '连续失败，插件已暂停'],
  ['Plugin circuit reset.', '已重置失败次数'],
  ['Plugin invocation completed.', '插件调用完成'],
]);

export function pluginMessage(message: string) {
  return messages.get(message) ?? plainText(message).replace(/^Graphify (\d+\.\d+\.\d+) with the Leiden backend is required\.$/, '缺少 Graphify $1 或 Leiden，可在插件详情中下载组件。');
}

const purposes: Record<string, string> = {
  'sentry-observability': '查看未解决的异常和堆栈摘要，将报错转成项目待办。',
  dbhub: '查看数据表、字段结构和前 20 行只读样例。',
  'ai-harness': '让本机 AI 工具使用当前项目的检查和协作功能。',
  'frontend-diagnostics': '检查项目中的代码规范和类型错误。',
  'flutter-dart': '查看 Flutter 设备、调试状态和运行错误。',
  'web-electron-verify': '检查网页或桌面应用，保存截图和错误记录。',
  graphify: '查看代码之间的关联，了解改动会影响哪些地方。',
};

export function pluginPurpose(plugin: PluginEntry) {
  return purposes[plugin.id] ?? plainText(plugin.description);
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
    if (plugin.id === 'sentry-observability') return pluginMessage(missing.find(c => c.id === 'issues')?.message
      ?? '请在插件详情中核对 Sentry 服务地址、组织和访问令牌。');
    if (plugin.id === 'web-electron-verify' && !missing.length) return '上次体检未通过，可重新检查运行组件。';
    const reason = (missing.find(c => c.id === 'backend') ?? missing[0])?.message;
    if (reason && /[\u4e00-\u9fff]/.test(reason) && ['dbhub', 'context7', 'graphify', 'web-electron-verify'].includes(plugin.id)) return pluginMessage(reason);
    if (reason && pluginMessage(reason) !== reason) return pluginMessage(reason);
    return '体检未通过，请在详情中检查依赖和配置。';
  }
  if (plugin.status === 'degraded') return '部分功能受限，请在详情中检查运行环境。';
}

export function recoveryNotice(plugin?: PluginEntry) {
  if (!plugin) return '无法确认解除结果，请刷新运行态。';
  if (plugin.status === 'circuit_open') return '插件仍处于暂停状态，请查看运行日志。';
  if (!plugin.enabled || plugin.status === 'disabled') return '插件已停用，请先核对启用状态。';
  if (plugin.status === 'degraded' || plugin.doctorStatus === 'fail' || plugin.lastError) {
    return '插件仍有异常，请查看体检结果和运行日志。';
  }
  if (plugin.id === 'frontend-diagnostics') return '已允许再次调用，请在代码诊断页重新检查并核对结果。';
  return '已允许再次调用，请重试原操作并核对结果。';
}
