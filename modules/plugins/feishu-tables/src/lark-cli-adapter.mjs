import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { openSystemBrowser, TASK_MEMBER_NAME_SCOPE, TASK_V2_SCOPES } from './auth.mjs';
import { ensureLarkCli, findLarkCli } from './install-lark-cli.mjs';

const managedConfig = path.join(os.homedir(), '.config', 'quiteer-loom', 'lark-cli');

// Desktop launches do not inherit a shell's proxy variables. Ask Windows for
// the effective proxy (including bypass rules) without passing any user input.
const exec = promisify(execFile);
async function windowsProxy() {
  const powershell = path.join(process.env.SystemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  const script = [
    '$proxy = [Net.WebRequest]::GetSystemWebProxy()',
    'foreach ($url in "https://open.feishu.cn","https://accounts.feishu.cn") { $proxy.GetProxy([uri]$url).AbsoluteUri }',
  ].join('; ');
  const { stdout } = await exec(powershell, ['-NoProfile', '-NonInteractive', '-Command', script],
    { timeout: 3000, windowsHide: true });
  return stdout.trim().split(/\r?\n/);
}

export async function applyLocalProxy(env, resolveProxy = windowsProxy) {
  if (Object.keys(env).some(key => /^(?:https?|all)_proxy$/i.test(key))) return;
  try {
    const [api, auth] = await resolveProxy();
    if (api !== auth) return;
    const url = new URL(api);
    if (url.protocol === 'http:' && ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)
        && !url.username && !url.password && url.port && url.href === url.origin + '/') {
      env.HTTPS_PROXY = url.origin;
    }
  } catch {
    // A missing or unavailable system resolver must not prevent direct connections.
  }
}

function cliEnvironment() {
  const env = { ...process.env };
  // Reuse a configured profile. Fresh installations stay outside the host project.
  if (!env.LARKSUITE_CLI_CONFIG_DIR && (fs.existsSync(path.join(managedConfig, 'config.json'))
    || !fs.existsSync(path.join(os.homedir(), '.lark-cli', 'config.json')))) {
    env.LARKSUITE_CLI_CONFIG_DIR = managedConfig;
  }
  return env;
}

export function cliError(err, stdout, stderr, isApiCall = false) {
  if (err.code === 'ENOENT') return Object.assign(new Error('请点击「绑定飞书」安装飞书 CLI。'), { code: 'cli_missing' });
  if (err.killed) return new Error('等待飞书 CLI 响应超时。');
  // Never echo the command line, device code or raw CLI diagnostics.
  for (const output of [stderr, stdout]) {
    try {
      const start = output.search(/^\s*\{/m);
      if (start < 0) continue;
      const detail = JSON.parse(output.slice(start, output.lastIndexOf('}') + 1));
      if (/no such host|lookup .*failed|dial tcp|i\/o timeout|proxyconnect|ENOTFOUND|EAI_AGAIN/i.test(output)) {
        return Object.assign(new Error('无法连接飞书，请检查网络、DNS 和系统代理后重试。'), { code: 'network_error' });
      }
      const code = detail.error?.subtype || detail.error?.type || detail.code;
      const apiCode = Number(detail.error?.code ?? detail.code);
      if (isApiCall && Number.isInteger(apiCode) && apiCode !== 0) {
        return Object.assign(new Error(`飞书 API 返回错误（${apiCode}）。`), { code: apiCode });
      }
      const reason = String(detail.error?.message || detail.msg || '');
      const message = /expired|过期/i.test(code + ' ' + reason) ? '飞书授权已过期，请重新绑定。'
        : /denied|refused|cancel|拒绝/i.test(reason) ? '飞书授权已取消或未获批准，可以重新绑定。'
        : /scope|permission|forbidden|AccessDenied|权限/i.test(reason) ? '当前飞书账号或应用缺少此操作的权限，请确认表格或文档权限并重新授权。'
        : `飞书操作失败（${Number(code) || Number(err.code) || "CLI"}），请检查连接和表格或文档权限后重试。`;
      return Object.assign(new Error(message), { code });
    } catch {
      // Native errors can be unstructured.
    }
  }
  return new Error(`飞书组件执行失败（${err.code}）。请检查网络、飞书授权和表格或文档权限。`);
}

export async function runLarkCli(args, { timeout = 60_000, signal, cwd, input, onStderr } = {}) {
  const binary = await findLarkCli();
  if (!binary) throw cliError({ code: 'ENOENT' });
  const env = cliEnvironment();
  if (process.platform === 'win32' && ['api', 'auth', 'config'].includes(args[0]) && args[1] !== 'qrcode') {
    await applyLocalProxy(env);
  }
  return new Promise((resolve, reject) => {
    if (cwd) Object.assign(env, { TMP: cwd, TEMP: cwd, TMPDIR: cwd });
    const child = execFile(binary, args, {
      cwd, env, timeout, signal, windowsHide: true, maxBuffer: 32 * 1024 * 1024,
    }, (error, stdout, stderr) => {
      if (error) {
        const failure = cliError(error, stdout, stderr, args[0] === 'api');
        // Keep raw output so callers can recognize structured results lark-cli
        // prints before exiting non-zero (e.g. authorization_complete with a warning).
        failure.stdout = stdout;
        failure.stderr = stderr;
        reject(failure);
      } else resolve(stdout);
    });
    if (onStderr) createInterface({ input: child.stderr }).on('line', onStderr);
    child.stdin.on('error', () => {}); // Early exits are reported by the callback.
    child.stdin.end(input);
  });
}

export async function getLarkCliStatus(run = runLarkCli) {
  try {
    const state = jsonObjectFrom(await run(['whoami', '--as', 'user'], { timeout: 12_000 }));
    if (!state) throw new Error('飞书 CLI 返回的账号状态无效。');
    const loggedIn = state.identity === 'user' && state.available === true;
    return { loggedIn, configured: Boolean(state.appId), cliInstalled: true,
      authMode: loggedIn ? 'lark-cli' : null, userName: loggedIn ? state.onBehalfOf?.userName : null,
      tokenStatus: state.tokenStatus };
  } catch (error) {
    if (error.code === 'not_configured' || error.code === 'cli_missing') {
      return { loggedIn: false, configured: false, cliInstalled: error.code !== 'cli_missing' };
    }
    throw error;
  }
}

export function verificationLink(raw) {
  try {
    const url = new URL(raw);
    if (url.protocol === 'https:' && !url.username && !url.password && !url.port
      && /(^|\.)(feishu\.cn|larksuite\.com|larkoffice\.com)$/.test(url.hostname)) return raw;
  } catch {
    // Ignore non-URL progress lines from config init.
  }
  return null;
}

async function showVerification(stage, url, { progress, run, openBrowser, browserFailure }) {
  if (!verificationLink(url)) throw new Error('飞书未返回可用的授权地址，请重试。');
  progress({ stage, url });
  if (openBrowser) {
    const browser = openSystemBrowser(url);
    // Some Linux openers stay alive for the lifetime of the browser.
    const fail = () => browserFailure.abort(new Error('无法打开飞书授权页，请检查系统默认浏览器后重试。'));
    browser.once('error', fail);
    browser.once('exit', code => { if (code !== 0) fail(); });
    browser.unref();
  }
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'quiteer-feishu-qr-'));
  try {
    await run(['auth', 'qrcode', url, '--output', 'login.png'], { cwd: dir, timeout: 5000 });
    const image = fs.readFileSync(path.join(dir, 'login.png'));
    progress({ stage, url, qr: `data:image/png;base64,${image.toString('base64')}` });
  } catch {
    // The verification link remains usable if QR generation fails.
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}

function jsonObjectFrom(output) {
  if (typeof output !== 'string') return null;
  try {
    const start = output.search(/^\s*\{/m);
    return start < 0 ? null : JSON.parse(output.slice(start, output.lastIndexOf('}') + 1));
  } catch {
    return null;
  }
}

// lark-cli exits with code 3 after storing a valid token when some requested
// scopes were not granted by the app. Its stdout still carries the completed
// authorization payload, which means the personal login itself succeeded.
function authorizationComplete(error, stdout) {
  for (const output of [error?.stdout, error?.stderr, stdout]) {
    const payload = jsonObjectFrom(output);
    if (payload?.event === 'authorization_complete') return payload;
  }
  return null;
}

export async function loginWithLarkCli({
  run: execute = runLarkCli, install = ensureLarkCli, progress = () => {}, openBrowser = true, signal,
} = {}) {
  const browserFailure = new AbortController();
  const active = signal ? AbortSignal.any([signal, browserFailure.signal]) : browserFailure.signal;
  const run = async (args, options = {}) => {
    active.throwIfAborted();
    try {
      return await execute(args, { ...options, signal: active });
    } catch (error) {
      active.throwIfAborted();
      throw error;
    }
  };
  const options = { run, progress, openBrowser, browserFailure };
  let state = await getLarkCliStatus(run);
  if (!state.cliInstalled) {
    progress({ stage: 'install' });
    await install(signal);
    state = await getLarkCliStatus(run);
  }
  if (!state.configured) {
    progress({ stage: 'setup' });
    let presented;
    try {
      await run(['config', 'init', '--new', '--brand', 'feishu', '--lang', 'zh'], {
        timeout: 600_000,
        onStderr(line) {
          const url = verificationLink(line.trim());
          if (url && !presented) {
            presented = showVerification('setup', url, options).catch(error => browserFailure.abort(error));
          }
        },
      });
    } finally { await presented; }
    active.throwIfAborted();
  }
  progress({ stage: 'authorize' });
  const grant = jsonObjectFrom(await run(['auth', 'login', '--scope',
    `bitable:app sheets:spreadsheet wiki:wiki:readonly docx:document:readonly drive:file:download offline_access ${TASK_V2_SCOPES} ${TASK_MEMBER_NAME_SCOPE}`, '--no-wait', '--json']));
  if (!grant?.device_code) throw new Error('飞书未发起个人授权，请重新绑定。');
  await showVerification('authorize', grant.verification_url, options);
  const timeout = Math.min(1800, Math.max(60, Number(grant.expires_in) || 600)) * 1000 + 10_000;
  let output = '';
  let completed = null;
  try {
    output = await run(['auth', 'login', '--device-code', grant.device_code, '--json'], { timeout });
  } catch (error) {
    completed = authorizationComplete(error, output);
    if (!completed) throw error;
  }
  completed ??= authorizationComplete(null, output);
  progress({ stage: 'verify' });
  const result = await getLarkCliStatus(run);
  if (!result.loggedIn) throw new Error('个人授权尚未完成，请重新绑定飞书。');
  const missingScopes = Array.isArray(completed?.missing)
    ? completed.missing.filter(scope => typeof scope === 'string') : [];
  return missingScopes.length ? { ...result, missingScopes } : result;
}

export async function logoutLarkCli(run = runLarkCli) {
  if ((await getLarkCliStatus(run)).configured) await run(['auth', 'logout', '--json']);
}

export async function larkRequest(method, apiPath, { params, body, output, cwd, signal, timeout } = {}, run = runLarkCli) {
  const args = ['api', method, apiPath, '--as', 'user'];
  if (params) args.push('--params', JSON.stringify(params));
  if (body) args.push('--data', '-');
  if (output) args.push('--output', output);
  const stdout = await run(args, { cwd, signal, timeout, input: body && JSON.stringify(body) });
  if (output) return;
  const result = JSON.parse(stdout);
  if (result.ok === false || (result.code != null && result.code !== 0)) {
    const code = result.error?.code ?? result.code ?? result.error?.subtype ?? result.error?.type;
    throw Object.assign(new Error(`飞书 API 返回错误（${code ?? 'unknown'}）：${result.error?.message || result.msg || '请求失败'}`), { code });
  }
  return result.data ?? result;
}
