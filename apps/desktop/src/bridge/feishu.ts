import { Channel, invoke } from '@tauri-apps/api/core';

export interface FeishuSessionState {
  loggedIn: boolean;
  cliInstalled?: boolean;
  cliInstallation?: { source: 'managed' | 'npm' | 'external'; executable: string } | null;
  error?: string;
  authMode?: 'lark-cli' | 'self-built' | 'oauth-qr';
  userName?: string;
  appId?: string;
}

export interface FeishuProgress {
  stage?: string;
  message?: string;
  url?: string;
  qr?: string;
  qrUrl?: string;
  code?: string;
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
  kind: 'bitable' | 'sheets' | 'docx' | 'doc';
  id: string;
  title: string;
  fields: FeishuField[];
  rows: FeishuRow[];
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
  if (!isTauri()) throw new Error('请在 Quiteer Loom 桌面端打开飞书表格。');
  return invoke<string>('feishu_table', {
    action,
    url,
    payload: JSON.stringify(payload),
    confirmed,
    projectRoot: projectRoot || null,
  });
}

export const feishuBridge = {
  async getSessionStatus(): Promise<FeishuSessionState> {
    if (!isTauri()) {
      return { loggedIn: false, error: '请在 Quiteer Loom 桌面端管理飞书连接。' };
    }
    try {
      const parsed = JSON.parse(await invoke<string>('get_feishu_session_status'));
      return {
        loggedIn: Boolean(parsed.loggedIn),
        authMode: parsed.authMode ?? undefined,
        cliInstalled: parsed.cliInstalled,
        cliInstallation: parsed.cliInstallation,
        error: parsed.error ?? undefined,
        userName: parsed.userName ?? undefined,
        appId: parsed.appId ?? undefined,
      };
    } catch (err) {
      return { loggedIn: false, error: err instanceof Error ? err.message : String(err) };
    }
  },

  async startLogin(opts?: {
    mode?: 'lark-cli' | 'self-built' | 'oauth-qr';
    appId?: string;
    appSecret?: string;
    onProgress?: (progress: FeishuProgress) => void;
  }): Promise<FeishuSessionState> {
    if (!isTauri()) throw new Error('飞书连接配置需在桌面端运行时执行。');
    const progress = new Channel<string>((line) => {
      try {
        opts?.onProgress?.(JSON.parse(line) as FeishuProgress);
      } catch {
        opts?.onProgress?.({ message: line });
      }
    });
    const raw = await invoke<string>('start_feishu_qr_login', {
      progress,
      mode: opts?.mode ?? null,
      appId: opts?.appId ?? null,
      appSecret: opts?.appSecret ?? null,
    });
    const parsed = JSON.parse(raw) as {
      loggedIn?: boolean;
      authMode?: 'lark-cli' | 'self-built' | 'oauth-qr';
      userName?: string;
      appId?: string;
    };
    if (!parsed.loggedIn) throw new Error('飞书授权或凭证校验未完成。');
    return {
      loggedIn: true,
      authMode: parsed.authMode,
      userName: parsed.userName,
      appId: parsed.appId,
    };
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
