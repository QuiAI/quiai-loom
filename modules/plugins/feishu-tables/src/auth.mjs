import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';

export const SECRETS_PATH = path.join(
  os.homedir(),
  '.config',
  'quiteer-loom',
  'secrets',
  'feishu-session.json',
);

export const DEFAULT_CALLBACK_PORT = 41928;
export const DEFAULT_REDIRECT_URI = `http://127.0.0.1:${DEFAULT_CALLBACK_PORT}/feishu/callback`;
export const TASK_V2_SCOPES = 'task:task:read task:task:write task:tasklist:read task:comment:read task:comment:write';
export const TASK_MEMBER_NAME_SCOPE = 'contact:user.basic_profile:readonly';
const userRefreshes = new Map();
const DEFAULT_FEISHU_API_BASE = 'https://open.feishu.cn';

export function readSecrets(secretsPath = SECRETS_PATH, unreadable = {}) {
  try {
    return JSON.parse(fs.readFileSync(secretsPath, 'utf8'));
  } catch (error) {
    return error.code === 'ENOENT' ? {} : unreadable;
  }
}

export function writeSecrets(data, secretsPath = SECRETS_PATH) {
  fs.mkdirSync(path.dirname(secretsPath), { recursive: true, mode: 0o700 });
  const temp = `${secretsPath}.${randomBytes(12).toString('hex')}.tmp`;
  try {
    fs.writeFileSync(temp, JSON.stringify(data, null, 2) + '\n', { mode: 0o600, flag: 'wx' });
    fs.renameSync(temp, secretsPath);
  } finally {
    fs.rmSync(temp, { force: true });
  }
}

export function clearSecrets(secretsPath = SECRETS_PATH) {
  if (fs.existsSync(secretsPath)) {
    fs.unlinkSync(secretsPath);
  }
}

// Select a complete pair so a partial environment cannot override half of a saved app.
function appCredentials(appId, appSecret) {
  if (typeof appId === 'string' && appId.trim() && typeof appSecret === 'string' && appSecret.trim()) {
    return { appId: appId.trim(), appSecret: appSecret.trim() };
  }
}

function environmentApp() {
  return appCredentials(process.env.QUITEER_FEISHU_APP_ID, process.env.QUITEER_FEISHU_APP_SECRET);
}

export function savedOAuthApp(saved) {
  if (saved?.authMode === 'oauth-qr') return appCredentials(saved.appId, saved.appSecret);
}

export function usesLocalOAuth(saved) {
  return Boolean(saved?.accessToken || saved?.authMode === 'oauth-qr' || (!saved?.authMode && environmentApp()));
}

export function openSystemBrowser(url) {
  const options = { detached: true, stdio: 'ignore', windowsHide: true };
  if (process.platform === 'win32') {
    return spawn('rundll32.exe', ['url.dll,FileProtocolHandler', url], options);
  }
  return spawn(process.platform === 'darwin' ? 'open' : 'xdg-open', [url], options);
}

function oauthTokens(response, json, previousRefreshToken = null) {
  const accessToken = json.access_token || json.data?.access_token;
  const refreshToken = json.refresh_token || json.data?.refresh_token || previousRefreshToken;
  const expiresIn = Number(json.expires_in ?? json.data?.expires_in ?? 7200);
  if (!response.ok || json.error || Number(json.code ?? 0) !== 0 || typeof accessToken !== 'string' || !accessToken.trim()
      || !Number.isFinite(expiresIn) || expiresIn <= 0) {
    const action = previousRefreshToken ? '登录态自动续期' : '换取令牌';
    throw new Error(`飞书${action}失败（${Number(json.code) || response.status}），请重新扫码登录。`);
  }
  return { accessToken, refreshToken, expiresAt: Date.now() + Math.min(expiresIn, Math.max(60, expiresIn - 300)) * 1000 };
}

async function refreshUserAccessToken(secrets, secretsPath, apiBase = DEFAULT_FEISHU_API_BASE) {
  const app = appCredentials(secrets.appId, secrets.appSecret) || environmentApp();
  if (!secrets.refreshToken || !app) {
    throw new Error('飞书登录态已过期且缺少续期凭证，请在桌面端重新点击「飞书扫码登录」。');
  }
  const resp = await fetch(`${apiBase}/open-apis/authen/v2/oauth/token`, {
    method: 'POST',
    signal: AbortSignal.timeout(12_000), redirect: 'error',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      grant_type: 'refresh_token',
      client_id: app.appId,
      client_secret: app.appSecret,
      refresh_token: secrets.refreshToken,
    }),
  });
  const updated = {
    ...secrets,
    authMode: 'oauth-qr',
    ...oauthTokens(resp, await resp.json(), secrets.refreshToken),
    updatedAt: new Date().toISOString(),
  };
  // A logout or newer login may have replaced the session during the request.
  const current = readSecrets(secretsPath);
  if (current.accessToken !== secrets.accessToken || current.refreshToken !== secrets.refreshToken) {
    if (current.accessToken && (!current.expiresAt || Date.now() < Number(current.expiresAt))) return current.accessToken;
    throw new Error('飞书个人授权已变更，请重新扫码登录。');
  }
  writeSecrets(updated, secretsPath);
  return updated.accessToken;
}

/**
 * 兼容自建应用 tenant_access_token（仅当显式配置 self-built 模式时）
 */
export async function getTenantAccessToken(secrets, secretsPath, apiBase = DEFAULT_FEISHU_API_BASE) {
  if (secrets.tenantAccessToken && secrets.expiresAt && Date.now() < secrets.expiresAt) {
    return secrets.tenantAccessToken;
  }
  const appId = secrets.appId || process.env.QUITEER_FEISHU_APP_ID || '';
  const appSecret = secrets.appSecret || process.env.QUITEER_FEISHU_APP_SECRET || '';
  if (!appId || !appSecret) {
    throw new Error('尚未登录飞书。请在 QuiAI Loom 桌面端点击「飞书扫码登录」。');
  }
  const json = await requestTenantAccessToken({ appId, appSecret }, { apiBase });
  const updated = {
    ...secrets,
    tenantAccessToken: json.tenant_access_token,
    expiresAt: Date.now() + Math.max(60, (json.expire || 7200) - 300) * 1000,
  };
  writeSecrets(updated, secretsPath);
  return json.tenant_access_token;
}

export async function requestTenantAccessToken({ appId, appSecret }, {
  apiBase = DEFAULT_FEISHU_API_BASE, signal = AbortSignal.timeout(12_000), fetchImpl = fetch,
} = {}) {
  const resp = await fetchImpl(`${apiBase}/open-apis/auth/v3/tenant_access_token/internal`, {
    method: 'POST', signal, redirect: 'error',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ app_id: appId, app_secret: appSecret }),
  });
  const json = await resp.json();
  if (!resp.ok || json.code !== 0 || !json.tenant_access_token) {
    throw new Error(`获取飞书 tenant_access_token 失败：${Number(json.code) || resp.status}`);
  }
  return json;
}

/**
 * 统一解析飞书 API 令牌：优先使用扫码登录的 user_access_token（过期自动用 refresh_token 续期）
 */
export async function resolveAccessToken(secretsPath = SECRETS_PATH, apiBase = DEFAULT_FEISHU_API_BASE) {
  const secrets = readSecrets(secretsPath);
  if (secrets.accessToken) return resolveUserAccessToken(secretsPath, apiBase);
  if (secrets.authMode === 'self-built') {
    return getTenantAccessToken(secrets, secretsPath, apiBase);
  }
  throw new Error('飞书个人账号未绑定或授权已过期，请在「插件与任务包」点击「绑定飞书」。');
}

export async function resolveUserAccessToken(secretsPath = SECRETS_PATH, apiBase = DEFAULT_FEISHU_API_BASE) {
  const secrets = readSecrets(secretsPath);
  if (!secrets.accessToken) throw new Error('飞书个人账号未绑定，请重新扫码登录。');
  if (!secrets.expiresAt || Date.now() < Number(secrets.expiresAt)) return secrets.accessToken;
  const active = userRefreshes.get(secretsPath);
  if (active && active.refreshToken === secrets.refreshToken) return active.promise;
  const promise = refreshUserAccessToken(secrets, secretsPath, apiBase);
  userRefreshes.set(secretsPath, { refreshToken: secrets.refreshToken, promise });
  try {
    return await promise;
  } finally {
    if (userRefreshes.get(secretsPath)?.promise === promise) userRefreshes.delete(secretsPath);
  }
}

/**
 * 飞书浏览器 OAuth 登录：
 * 1. 拉起 127.0.0.1:<port>/feishu/callback 本地回调服务
 * 2. 打开系统浏览器访问飞书官方授权页（原生呈现飞书 App 扫码登录）
 * 3. 捕获回调 code → 换取真实 user_access_token & refresh_token → 拉取用户名 → 0600 落盘
 */
export function runInteractiveOAuthLogin({
  appId,
  appSecret,
  port = DEFAULT_CALLBACK_PORT,
  secretsPath = SECRETS_PATH,
  apiBase = DEFAULT_FEISHU_API_BASE,
  openBrowser = true,
  timeoutMs = 180_000,
  onListening,
  beforeSave,
  signal,
} = {}) {
  signal?.throwIfAborted();
  const app = appCredentials(appId, appSecret) || environmentApp() || savedOAuthApp(readSecrets(secretsPath));
  if (!app) {
    return Promise.reject(Object.assign(new Error('飞书网页登录需要配置 OAuth 应用的 App ID 和 App Secret。'),
      { code: 'FEISHU_WEB_UNCONFIGURED' }));
  }

  const redirectUri = `http://127.0.0.1:${port}/feishu/callback`;
  const state = randomBytes(32).toString('base64url');
  const authParams = new URLSearchParams({
    client_id: app.appId,
    response_type: 'code',
    scope: [...new Set([
      ...(process.env.QUITEER_FEISHU_SCOPES || `bitable:app:readonly sheets:spreadsheet:readonly drive:drive:readonly wiki:wiki:readonly docx:document:readonly drive:file:download offline_access ${TASK_MEMBER_NAME_SCOPE}`).split(/\s+/).filter(Boolean),
      ...TASK_V2_SCOPES.split(' '),
    ])].join(' '),
    redirect_uri: redirectUri,
    state,
  });
  const authorizeBase = apiBase === DEFAULT_FEISHU_API_BASE ? 'https://accounts.feishu.cn' : apiBase;
  const authorizeUrl = `${authorizeBase}/open-apis/authen/v1/authorize?${authParams.toString()}`;

  return new Promise((resolve, reject) => {
    let settled = false;
    let exchanging = false;
    const finish = (err, val) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal?.removeEventListener('abort', cancel);
      server.close();
      if (err) reject(err);
      else resolve(val);
    };

    const server = http.createServer(async (req, res) => {
      try {
        const u = new URL(req.url || '/', `http://127.0.0.1:${port}`);
        if (u.pathname !== '/feishu/callback') {
          res.writeHead(404);
          res.end('Not Found');
          return;
        }
        const code = u.searchParams.get('code');
        const retState = u.searchParams.get('state');
        if (retState !== state || settled || exchanging) {
          res.writeHead(400, { 'Content-Type': 'text/html; charset=utf-8' });
          res.end('<h3>飞书授权失败或 state 校验未通过，请返回 QuiAI Loom 重试。</h3>');
          return;
        }

        if (!code) {
          res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
          res.end('飞书授权未完成，请返回 QuiAI Loom 重试。');
          finish(new Error('飞书授权未完成'));
          return;
        }

        exchanging = true;
        const tokenResp = await fetch(`${apiBase}/open-apis/authen/v2/oauth/token`, {
          method: 'POST', signal, redirect: 'error',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            grant_type: 'authorization_code',
            client_id: app.appId,
            client_secret: app.appSecret,
            code,
            redirect_uri: redirectUri,
          }),
        });
        const tokenJson = await tokenResp.json();
        const tokens = oauthTokens(tokenResp, tokenJson);

        let userName = tokenJson.data?.name || '飞书用户';
        try {
          const infoResp = await fetch(`${apiBase}/open-apis/authen/v1/user_info`, {
            signal, redirect: 'error',
            headers: { Authorization: `Bearer ${tokens.accessToken}` },
          });
          const infoJson = await infoResp.json();
          if (infoJson?.data?.name) userName = infoJson.data.name;
        } catch {
          // keep fallback name
        }

        const session = {
          authMode: 'oauth-qr',
          ...app,
          userName,
          ...tokens,
          savedAt: new Date().toISOString(),
        };
        beforeSave?.();
        if (settled) {
          res.writeHead(408);
          res.end();
          return;
        }
        writeSecrets(session, secretsPath);

        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(
          `<!doctype html><meta charset="utf-8"><body style="font-family:sans-serif;padding:40px;text-align:center"><h2>飞书授权成功</h2><p>登录态已保存至 QuiAI Loom，可以关闭此标签页。</p></body>`,
        );
        finish(null, { loggedIn: true, userName, expiresAt: session.expiresAt, secretsPath });
      } catch (err) {
        res.writeHead(500, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end('登录换取令牌失败，请返回 QuiAI Loom 查看详情。');
        finish(err);
      }
    });

    const timer = setTimeout(() => {
      finish(new Error('飞书授权超时，请重试。'));
    }, timeoutMs);

    const cancel = () => finish(signal.reason);
    signal?.addEventListener('abort', cancel, { once: true });
    server.on('error', (err) => finish(err));
    server.listen(port, '127.0.0.1', () => {
      if (openBrowser) {
        const browser = openSystemBrowser(authorizeUrl);
        browser.once('error', finish);
        browser.once('exit', (code) => {
          if (code) finish(new Error('无法打开飞书授权页'));
        });
        browser.unref();
      }
      if (typeof onListening === 'function') onListening({ authorizeUrl, redirectUri, state });
    });
  });
}
