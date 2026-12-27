import type { FeishuWebTasks } from '@quiai/loom-protocol';
import { sourcesBridge } from './sources';
import { Channel, invoke } from '@tauri-apps/api/core';

export interface FeishuSessionState {
  loggedIn: boolean;
  cliInstalled?: boolean;
  cliInstallation?: { source: 'managed' | 'npm' | 'external'; executable: string } | null;
  error?: string;
  authMode?: 'lark-cli' | 'self-built' | 'oauth-qr' | 'web';
  userName?: string;
  appId?: string;
}

export interface FeishuProgress {
  loginId?: string;
  stage?: string;
  message?: string;
  url?: string;
  qr?: string;
  qrUrl?: string;
  code?: string;
}

export function feishuAuthError(error: unknown) {
  let text = error instanceof Error ? error.message : String(error);
  try {
    const parsed = JSON.parse(text);
    if (parsed.incomplete && typeof parsed.message === 'string') text = parsed.message;
  } catch { /* Native command errors are plain text. */ }
  return error instanceof SyntaxError || /https?:\/\/|device_code|app_secret|access_token/i.test(text)
    ? '飞书授权响应异常，请重试。' : text;
}

export function verificationUrl(raw?: string) {
  if (!raw) return '';
  try {
    const url = new URL(raw);
    if (url.protocol === 'https:' && !url.username && !url.password && !url.port
      && /(^|\.)(feishu\.cn|larksuite\.com|larkoffice\.com)$/.test(url.hostname)) return url.href;
  } catch { /* Only official verification pages may launch the browser. */ }
  return '';
}

export async function openFeishuAuthorization(raw: string) {
  const url = verificationUrl(raw);
  if (!url) throw new Error('飞书授权地址无效，请重新登录。');
  try {
    await sourcesBridge.openUrl(url);
  } catch {
    throw new Error('无法打开系统浏览器，请检查默认浏览器后重试，或使用飞书扫码。');
  }
}

export function loginProgress(previous: FeishuProgress, event: FeishuProgress): FeishuProgress {
  const stage = event.stage || previous.stage;
  const raw = event.url || event.qrUrl;
  const url = verificationUrl(raw);
  const qr = [event.qr, event.qrUrl].find(value => value?.startsWith('data:image/png;base64,'));
  const changed = stage !== previous.stage || Boolean(url && url !== previous.url);
  return {
    stage, loginId: event.loginId || previous.loginId,
    qr: qr || (changed ? undefined : previous.qr),
    url: url || (changed ? undefined : previous.url),
    message: event.message || (changed ? undefined : previous.message),
  };
}

export interface FeishuField {
  key: string;
  label: string;
  type: 'text' | 'number' | 'select' | 'multi' | 'date' | 'checkbox' | 'cell' | 'readonly';
  options?: string[];
}

export interface FeishuRow {
  id: string;
  values: Record<string, unknown>;
  stamp?: string;
}

export interface FeishuDocChild {
  title: string;
  nodeToken: string;
  objType: string;
  hasChild?: boolean;
  url: string;
}

export interface FeishuDocAttachment {
  fileToken: string;
  filename: string;
  mime?: string;
  size?: number;
  kind: 'file' | 'image';
  inlined?: boolean;
}

export interface FeishuTable {
  kind: 'bitable' | 'sheets' | 'docx' | 'doc' | 'web';
  id: string;
  title: string;
  fields: FeishuField[];
  rows: FeishuRow[];
  warnings?: string[];
  content?: string;
  children?: FeishuDocChild[];
  attachments?: FeishuDocAttachment[];
}

function isTauri(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
}

const activeTableReads = new Map<string, { url: string; result: Promise<string> }>();

async function feishuTableCall(
  action: string,
  url: string,
  payload: object,
  confirmed = false,
  projectRoot?: string,
): Promise<string> {
  if (!isTauri()) throw new Error('请在 QuiAI Loom 桌面端打开飞书表格。');
  return invoke<string>('feishu_table', {
    action,
    url,
    payload: JSON.stringify(payload),
    confirmed,
    projectRoot: projectRoot || null,
  });
}

export const feishuBridge = {
  async readWebTasks(url = ''): Promise<FeishuWebTasks> {
    const result = JSON.parse(await feishuTableCall('web-tasks', url, {}));
    if (!Array.isArray(result?.tasks) || !Array.isArray(result?.warnings)) throw new Error('飞书任务读取结果无效，请重试。');
    return result;
  },

  async readWeb(url: string): Promise<FeishuTable> {
    return JSON.parse(await feishuTableCall('web-read', url, {}));
  },

  async openWeb(url: string): Promise<void> {
    await feishuTableCall('web-open', url, {});
  },

  async getSessionStatus(): Promise<FeishuSessionState> {
    if (!isTauri()) {
      return { loggedIn: false, error: '请在 QuiAI Loom 桌面端管理飞书连接。' };
    }
    try {
      const parsed = JSON.parse(await invoke<string>('get_feishu_session_status'));
      return {
        loggedIn: parsed.loggedIn === true,
        authMode: parsed.authMode ?? undefined,
        cliInstalled: parsed.cliInstalled,
        cliInstallation: parsed.cliInstallation,
        error: parsed.error ?? undefined,
        userName: parsed.userName ?? undefined,
        appId: parsed.appId ?? undefined,
      };
    } catch (err) {
      return { loggedIn: false, error: feishuAuthError(err) };
    }
  },

  async startLogin(opts?: {
    mode?: 'web' | 'browser' | 'lark-cli' | 'self-built' | 'oauth-qr';
    appId?: string;
    appSecret?: string;
    signal?: AbortSignal;
    onProgress?: (progress: FeishuProgress) => void;
  }): Promise<FeishuSessionState> {
    if (!isTauri()) throw new Error('飞书连接配置需在桌面端运行时执行。');
    let state: FeishuProgress = {};
    let finished = false;
    const cancel = () => {
      if (state.loginId) void feishuBridge.cancelLogin(state.loginId).catch(() => {});
    };
    opts?.signal?.addEventListener('abort', cancel, { once: true });
    const progress = new Channel<string>((line) => {
      if (finished) return;
      let event: FeishuProgress;
      try { event = JSON.parse(line); } catch { return; }
      const next = loginProgress(state, event);
      const shouldOpen = opts?.mode === 'web' && next.url &&
        (next.stage !== state.stage || next.url !== state.url);
      state = next;
      if (opts?.signal?.aborted) {
        if (event.loginId) cancel();
        return;
      }
      opts?.onProgress?.(next);
      if (shouldOpen && next.url) {
        void openFeishuAuthorization(next.url).catch(error => {
          if (finished || opts.signal?.aborted || state.stage !== next.stage || state.url !== next.url) return;
          state = { ...state, message: error.message };
          opts.onProgress?.(state);
        });
      }
    });
    const raw = await invoke<string>('start_feishu_qr_login', {
      progress,
      mode: opts?.mode ?? null,
      appId: opts?.appId ?? null,
      appSecret: opts?.appSecret ?? null,
    }).finally(() => {
      finished = true;
      opts?.signal?.removeEventListener('abort', cancel);
    });
    const parsed = JSON.parse(raw) as FeishuSessionState;
    if (parsed.loggedIn !== true) throw new Error('飞书授权或凭证校验未完成。');
    return {
      loggedIn: true,
      cliInstalled: parsed.cliInstalled,
      authMode: parsed.authMode,
      userName: parsed.userName,
      appId: parsed.appId,
    };
  },

  async cancelLogin(loginId: string): Promise<void> {
    if (!/^[0-9a-f]{32}$/.test(loginId)) throw new Error('飞书登录请求编号无效。');
    await invoke('start_feishu_qr_login', { mode: `cancel:${loginId}`, progress: null, appId: null, appSecret: null });
  },

  async logout(): Promise<void> {
    if (!isTauri()) return;
    await invoke<string>('logout_feishu_session');
  },

  async manageCli(action: 'install' | 'uninstall', expected?: string) {
    if (!isTauri()) throw new Error('请在桌面端管理飞书 CLI。');
    const raw = await invoke<string>('manage_feishu_cli', {
      action,
      confirmed: true,
      expected: expected ?? null,
    });
    return JSON.parse(raw) as { removed?: boolean; executable?: string };
  },

  async listTable(url: string, projectRoot?: string): Promise<FeishuTable> {
    const project = projectRoot ?? '';
    for (;;) {
      const pending = activeTableReads.get(project);
      if (!pending) break;
      if (pending.url === url) return JSON.parse(await pending.result) as FeishuTable;
      await pending.result.catch(() => undefined);
    }
    const result = feishuTableCall('list', url, {}, false, projectRoot);
    activeTableReads.set(project, { url, result });
    try {
      return JSON.parse(await result) as FeishuTable;
    } finally {
      if (activeTableReads.get(project)?.result === result) {
        activeTableReads.delete(project);
      }
    }
  },

  async mutateRow(
    action: 'create' | 'update' | 'delete',
    url: string,
    payload: { tableId: string; id?: string; fields?: Record<string, unknown>; stamp?: string },
    confirmed = true,
    projectRoot?: string,
  ): Promise<void> {
    await feishuTableCall(action, url, payload, confirmed, projectRoot);
  },
};
