import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

export function resolveQpilotBinary(config = {}) {
  const configured = typeof config?.binaryPath === 'string' ? config.binaryPath.trim() : '';
  return configured || 'qpilot';
}

export async function doctor(config = {}, options = {}) {
  const bin = resolveQpilotBinary(config);
  const checks = [];

  try {
    const { stdout } = await execFileAsync(bin, ['--version'], {
      timeout: 5000,
      signal: options.signal,
      windowsHide: true,
    });
    const version = String(stdout || '').trim() || 'installed';
    checks.push({
      key: 'qpilot-binary',
      label: 'qpilot 可执行文件',
      status: 'pass',
      version,
      detail: `已检测到 ${bin} (${version})`,
    });
  } catch (err) {
    checks.push({
      key: 'qpilot-binary',
      label: 'qpilot 可执行文件',
      status: 'fail',
      missingRequired: 'component',
      detail: `未检测到 ${bin}：${err instanceof Error ? err.message : String(err)}`,
      installCmd: '从 https://github.com/TaiAiAc/quiteer-pilot/releases/tag/v0.4.0 下载 qpilot 并加入 PATH，或在插件配置中填写 binaryPath',
    });
  }

  const endpoint = typeof config?.cdpEndpoint === 'string' ? config.cdpEndpoint.trim() : '';
  if (endpoint) {
    try {
      const targetUrl = endpoint.endsWith('/json/version') ? endpoint : `${endpoint.replace(/\/$/, '')}/json/version`;
      const res = await fetch(targetUrl, { signal: options.signal });
      checks.push({
        key: 'cdp-endpoint',
        label: 'CDP 调试端口连通性',
        status: res.ok ? 'pass' : 'warn',
        detail: res.ok ? `已连接 ${endpoint}` : `HTTP ${res.status} (${endpoint})`,
      });
    } catch (err) {
      checks.push({
        key: 'cdp-endpoint',
        label: 'CDP 调试端口连通性',
        status: 'warn',
        detail: `暂未连通 ${endpoint}（应用未启动调试端口时属正常）`,
      });
    }
  }

  return checks;
}
