import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import { managedResourceRoot } from '../../../toolchain/runtime/plugin-resources.mjs';
import { installedNodeBin, resolveNodeBin } from '../../../toolchain/runtime/managed-node-bin.mjs';
import { normalizeConfig, VerifyError } from './workspace.mjs';

const exec = promisify(execFile);
export const devtoolsEnv = {
  CHROME_DEVTOOLS_MCP_NO_UPDATE_CHECKS: '1',
  CHROME_DEVTOOLS_MCP_NO_USAGE_STATISTICS: '1',
};
const tools = [
  ['playwright-cli', '@playwright/cli', 'Playwright CLI'],
  ['chrome-devtools-mcp', 'chrome-devtools-mcp', 'Chrome DevTools MCP'],
];

function installedTool(name, pkg, env) {
  for (const entry of (env.PATH ?? env.Path ?? '').split(path.delimiter)) {
    const folder = entry.replace(/^"|"$/g, '');
    if (!path.isAbsolute(folder)) continue;
    for (const extension of process.platform === 'win32' ? ['.exe', '.cmd'] : ['']) {
      const file = path.join(folder, name + extension);
      if (!fs.existsSync(file)) continue;
      const script = installedNodeBin(folder, pkg, name);
      if (script) return { file: process.execPath, prefix: [script] };
      if (extension !== '.cmd') return { file, prefix: [] };
    }
  }
}

export async function invoke(tool, args, cwd, env = process.env, timeout = 25_000) {
  return (await exec(tool.file, [...tool.prefix, ...args], {
    cwd, env, timeout, windowsHide: true, maxBuffer: 16 * 1024 * 1024,
  })).stdout.trim();
}

export async function probeCdp(endpoint, signal) {
  try {
    const response = await fetch(endpoint + '/json/version', {
      signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(2500)]) : AbortSignal.timeout(2500),
      redirect: 'error',
    });
    if (!response.ok) return;
    const version = await response.json();
    if (typeof version.Browser === 'string' && /^wss?:\/\//.test(version.webSocketDebuggerUrl)) return version.Browser;
  } catch { /* Connection and protocol failures share the same diagnostic. */ }
}

function localEndpoints(projectRoot) {
  const ports = new Set([9222, 9223, 9333]);
  if (projectRoot) {
    try {
      const { scripts } = JSON.parse(fs.readFileSync(path.join(projectRoot, 'package.json'), 'utf8'));
      for (const script of Object.values(scripts ?? {})) {
        if (typeof script !== 'string') continue;
        for (const [, value] of script.matchAll(/--remote-debugging-port(?:=|\s+)(\d{1,5})\b/g)) {
          const port = Number(value);
          if (port > 0 && port <= 65535 && ports.size < 12) ports.add(port);
        }
      }
    } catch { /* Projects without a readable package manifest use the common ports. */ }
  }
  return [...ports].map(port => 'http://127.0.0.1:' + port);
}

export async function resolveCdp(endpoint, { projectRoot, signal, url, probe = probeCdp } = {}) {
  const candidates = endpoint ? [endpoint] : localEndpoints(projectRoot);
  const results = await Promise.all(candidates.map(async address => {
    const version = await probe(address, signal);
    return version && { endpoint: address, version };
  }));
  let matches = results.filter(Boolean);
  if (matches.length > 1 && url) {
    const targets = await Promise.all(matches.map(async match => {
      try {
        const timeout = AbortSignal.timeout(1500);
        const response = await fetch(match.endpoint + '/json/list', {
          signal: signal ? AbortSignal.any([signal, timeout]) : timeout, redirect: 'error',
        });
        if (!response.ok) return;
        const pages = await response.json();
        return pages.some(page => page.type === 'page' && page.url === url);
      } catch { /* An unverified instance cannot be ruled out. */ }
    }));
    if (!targets.includes(undefined) && targets.some(Boolean)) matches = matches.filter((_, i) => targets[i]);
  }
  if (matches.length === 1) return matches[0];
  if (matches.length > 1) return {
    ambiguous: true,
    detail: '检测到多个调试实例，请让 Harness 用 --url 或 --cdp-endpoint 指定目标。可用地址 ' +
      matches.map(match => match.endpoint).join('、'),
  };
  return { detail: endpoint
    ? '无法连接固定 CDP 地址 ' + endpoint + '，请核对本次验证目标。'
    : '等待浏览器或 Electron 开启 CDP。验证时自动连接，无需填写地址。' };
}

export async function inspect(config, options = {}) {
  const { env = process.env, cwd, signal, root = managedResourceRoot('web-electron-verify') } = options;
  const available = {};
  let foundTool = false;
  const connection = options.componentsOnly ? null : resolveCdp(config.cdpEndpoint, options);
  const checks = await Promise.all(tools.map(async ([name, pkg, label]) => {
    const existing = installedTool(name, pkg, env);
    const script = resolveNodeBin(root, pkg, name);
    const bundled = script && { file: process.execPath, prefix: [script] };
    if (existing || bundled) foundTool = true;
    for (const tool of [existing, bundled]) {
      if (!tool || signal?.aborted) continue;
      try {
        const toolEnv = name === 'chrome-devtools-mcp' ? { ...env, ...devtoolsEnv } : env;
        const version = await invoke(tool, ['--version'], cwd, toolEnv, 8000);
        if (version) {
          available[name] = tool;
          return { key: name, label, status: 'pass', version };
        }
      } catch { /* A broken local command must not mask the managed runtime. */ }
    }
    return { key: name, label, status: 'warn', detail: '未找到可用的 ' + label + '。' };
  }));
  const { endpoint, version, detail, ambiguous } = await connection ?? {};
  if (connection) checks.push(version
    ? { key: 'cdp', label: 'CDP', status: 'pass', version, detail: endpoint }
    : { key: 'cdp', label: 'CDP', status: 'fail', detail });
  const first = config.preferCliOverMcp ? 'playwright-cli' : 'chrome-devtools-mcp';
  const second = config.preferCliOverMcp ? 'chrome-devtools-mcp' : 'playwright-cli';
  const backend = [first, second].find(name => available[name]);
  if (!backend) checks.push({
    key: 'backend', label: 'Capture backend', status: 'fail',
    ...(!foundTool && !signal?.aborted && { missingRequired: 'component' }),
    detail: foundTool ? '验证工具版本探测失败，请稍后重新体检。' : '未找到可用的验证工具，请在插件市场下载运行资源。',
  });
  return { backend, endpoint, ambiguous, tool: available[backend], checks };
}

export async function doctor(values, options) {
  try {
    const { checks } = await inspect(normalizeConfig({ ...values, cdpEndpoint: '' }), { ...options, componentsOnly: true });
    return checks;
  } catch (error) {
    if (!(error instanceof VerifyError)) throw error;
    return [{ key: 'config', label: 'Configuration', status: 'fail', detail: error.message }];
  }
}
