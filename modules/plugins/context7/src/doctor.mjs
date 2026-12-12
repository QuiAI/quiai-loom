import fs from 'node:fs';
import path from 'node:path';
import { managedResourceRoot } from '../../../toolchain/runtime/plugin-resources.mjs';
import { installedNodeBin, resolveNodeBin } from '../../../toolchain/runtime/managed-node-bin.mjs';

const packageName = '@upstash/context7-mcp';

export function findExecutable(name, env = process.env, platform = process.platform) {
  const windows = platform === 'win32';
  const extensions = windows ? ['.exe', '.com', '.cmd', '.bat'] : [''];
  for (const dir of (env.PATH ?? env.Path ?? '').split(path.delimiter)) {
    const directory = dir.replace(/^"|"$/g, '');
    if (!path.isAbsolute(directory)) continue;
    for (const extension of extensions) {
      const candidate = path.join(directory, name + extension);
      try {
        if (!fs.statSync(candidate).isFile()) continue;
        fs.accessSync(candidate, windows ? fs.constants.F_OK : fs.constants.X_OK);
        return candidate;
      } catch { /* The candidate is absent or inaccessible. */ }
    }
  }
}

export function context7Command({
  env = process.env, lookup = name => findExecutable(name, env), root = managedResourceRoot('context7'),
} = {}) {
  const name = 'context7-mcp';
  const installed = lookup(name);
  const local = installed && installedNodeBin(path.dirname(installed), packageName, name);
  const script = local || resolveNodeBin(root, packageName, name);
  if (script) return { file: process.execPath, args: [script] };
  if (!installed) return;
  // Keep compatibility with user-provided batch wrappers, never run an install command.
  if (process.platform === 'win32' && /\.(cmd|bat)$/i.test(installed)) {
    return { file: path.join(env.SystemRoot ?? 'C:\\Windows', 'System32', 'cmd.exe'), args: ['/d', '/c', name] };
  }
  return { file: installed, args: [] };
}

export function doctor({ config = {} } = {}, options = {}) {
  const { nodeVersion = process.versions.node, env = process.env } = options;
  const [major, minor, patch] = nodeVersion.split('.').map(Number);
  const nodeReady = major > 20 || major === 20 && (minor > 18 || minor === 18 && patch >= 1);
  const mcp = context7Command(options);
  const key = config.CONTEXT7_API_KEY || env.CONTEXT7_API_KEY;
  return [
    {
      key: 'node', label: 'Node.js', status: nodeReady ? 'pass' : 'fail', version: nodeVersion,
      ...(!nodeReady && { missingRequired: 'component', detail: 'Context7 需要 Node.js 20.18.1 或更高版本。' }),
    },
    {
      key: 'mcp', label: 'Context7 MCP', status: mcp ? 'pass' : 'fail',
      ...(!mcp && { missingRequired: 'component', detail: '未找到 Context7 MCP，请在插件市场下载运行资源。' }),
    },
    {
      key: 'api-key', label: 'Context7 API Key', status: 'pass',
      detail: key ? '已配置。' : '未设置可选的 API Key。',
    },
  ];
}
