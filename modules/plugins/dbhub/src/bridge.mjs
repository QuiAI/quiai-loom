import { existsSync, mkdtempSync, rmSync, rmdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { managedResourceRoot } from '../../../toolchain/runtime/plugin-resources.mjs';
import { installedNodeBin, resolveNodeBin } from '../../../toolchain/runtime/managed-node-bin.mjs';
import { defaultTimeoutMs, dsnStatus, redactSchema, validTimeout } from './config.mjs';

const require = createRequire(new URL('../../../toolchain/package.json', import.meta.url));
const { Client } = require('@modelcontextprotocol/sdk/client/index.js');
const { StdioClientTransport } = require('@modelcontextprotocol/sdk/client/stdio.js');
const { PluginError } = await import(pathToFileURL(require.resolve('@shadow/protocol')).href);
// Resolve alongside the daemon, including when plugins are bundled as sibling resources.
const launcher = fileURLToPath(new URL('./launch.mjs', import.meta.url));
export const version = '2.1.0';

// Client.connect starts closing asynchronously on handshake failure. Wait for
// that same close before releasing the cache directory, especially on Windows.
class BridgeTransport extends StdioClientTransport {
  close() {
    this.closing ??= super.close();
    return this.closing;
  }
}

function dbhubEntry(cachePath) {
  const pkg = '@bytebase/dbhub';
  const local = resolveNodeBin(path.join(cachePath, 'runtime'), pkg, 'dbhub', version);
  if (local) return local;
  const names = process.platform === 'win32' ? ['dbhub.cmd', 'dbhub.exe'] : ['dbhub'];
  for (const candidate of (process.env.PATH ?? '').split(path.delimiter)) {
    const dir = candidate.replace(/^"|"$/g, '');
    if (!path.isAbsolute(dir) || !names.some(name => existsSync(path.join(dir, name)))) continue;
    const existing = installedNodeBin(dir, pkg, 'dbhub', version);
    if (existing) return existing;
  }
  return resolveNodeBin(managedResourceRoot('dbhub'), pkg, 'dbhub', version);
}

function nodeSupported() {
  const [major, minor] = process.versions.node.split('.').map(Number);
  return major > 22 || (major === 22 && minor >= 5);
}

export async function doctor(ctx) {
  const status = dsnStatus(ctx.config);
  const hasRuntime = Boolean(dbhubEntry(ctx.cachePath));
  return [
    nodeSupported() ? { key: 'node', label: 'Node.js', status: 'pass', version: process.versions.node } : {
      key: 'node', label: 'Node.js', status: 'fail', missingRequired: 'component', detail: 'DBHub 需要 Node.js 22.5 或更高版本。',
    },
    hasRuntime ? { key: 'dbhub', label: '@bytebase/dbhub', status: 'pass', version } : {
      key: 'dbhub', label: '@bytebase/dbhub', status: 'fail', missingRequired: 'component',
      detail: '未找到 DBHub ' + version + '，请在插件市场下载运行资源。',
    },
    { key: 'dsn', label: 'DSN', status: status === 'valid' ? 'pass' : 'fail',
      ...(status === 'missing' && { missingRequired: 'configuration' }),
      detail: {
        valid: '已从连接串识别数据库类型。',
        missing: '请提供只读数据库连接串（DSN）。',
        invalid: '请填写与数据库类型匹配的连接地址（DSN）。',
        'sqlite-missing': '请选择已有的 SQLite 数据库文件。',
      }[status] },
    validTimeout(ctx.config.queryTimeoutMs ?? defaultTimeoutMs)
      ? { key: 'timeout', label: 'Query timeout', status: 'pass' }
      : { key: 'timeout', label: 'Query timeout', status: 'fail', detail: '请输入 1 到 120000 之间的整数，单位为毫秒。' },
  ];
}

export function buildBridgeArgs(entry, timeoutMs, configPath) {
  return [launcher, '--readonly', entry, String(timeoutMs), configPath];
}

export async function probeSchema(ctx, input = {}) {
  const timeout = ctx.config.queryTimeoutMs ?? defaultTimeoutMs;
  if (dsnStatus(ctx.config) !== 'valid' || !validTimeout(timeout)) {
    throw new PluginError('PLUGIN_CONFIG_INVALID', 'DBHub configuration is incomplete or invalid.');
  }
  const entry = dbhubEntry(ctx.cachePath);
  if (!entry || !nodeSupported()) throw new PluginError('PLUGIN_RUNTIME_UNAVAILABLE', 'Run the DBHub doctor to check runtime dependencies.');
  const directory = mkdtempSync(path.join(ctx.cachePath, 'probe-'));
  const transport = new BridgeTransport({
    command: process.execPath,
    args: buildBridgeArgs(entry, timeout, path.join(directory, 'dbhub.toml')),
    cwd: directory,
    env: { LOOM_DBHUB_DSN: ctx.config.dsn },
    stderr: 'ignore',
    maxBufferSize: 1024 * 1024,
  });
  const client = new Client({ name: 'loom-dbhub', version: '1' });
  const signal = AbortSignal.any([ctx.signal, AbortSignal.timeout(timeout)]);
  let exited = false;
  client.onclose = () => { exited = true; };
  try {
    await client.connect(transport, { signal, timeout });
    const response = await client.callTool({
      name: 'search_objects',
      arguments: {
        object_type: input.objectType ?? 'table', pattern: input.pattern ?? '%',
        detail_level: 'names', limit: 100,
      },
    }, undefined, { signal, timeout });
    if (response.isError) throw new Error();
    const data = response.structuredContent ?? JSON.parse(response.content?.[0]?.text ?? '{}');
    if (data.success !== true || !Array.isArray(data.data?.results)) throw new Error();
    return redactSchema(data.data, ctx.config.dsn);
  } catch {
    if (signal.aborted) throw new PluginError('PLUGIN_TIMEOUT', 'DBHub Schema probe timed out.');
    if (exited || !transport.pid) throw new PluginError('PLUGIN_PROCESS_EXIT', 'DBHub exited before completing the Schema probe.');
    throw new PluginError('PLUGIN_CALL_FAILED', 'DBHub could not complete the Schema probe.');
  } finally {
    await transport.close().catch(() => {});
    try { rmSync(path.join(directory, 'dbhub.toml'), { force: true }); } catch { /* Allow cache clear to clean up. */ }
    try { rmdirSync(directory); } catch { /* Allow cache clear to clean up. */ }
  }
}
