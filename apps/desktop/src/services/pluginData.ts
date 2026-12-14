import { SQLITE_WAL_MESSAGE } from '@shadow/protocol';
import { invoke } from '@tauri-apps/api/core';
import { desktopRead } from '../modules/desktopRead';

export const dsnPlaceholder = 'sqlite:///C:/data/app.db 或 postgresql://user@host:5432/db';

export interface Issue {
  id: string; project: string; title: string; level?: string; count: number; lastSeen: string; url: string;
}
export interface Summary { stack: string; environment: string }
export interface Profile { name: string; schema: string; timeout: number }
export interface TableRef { schema: string; table: string }
export interface Preview {
  columns: { name: string; type: string; primary: boolean; nullable: boolean; comment?: string }[];
  rows: unknown[][];
}

export class ActiveWalError extends Error {
  constructor() { super(SQLITE_WAL_MESSAGE); }
}

export class SentryReadError extends Error {}

export async function pluginData<T>(projectRoot: string, id: 'dbhub' | 'sentry-observability',
  input: Record<string, unknown>, timeout = 35000): Promise<T> {
  const reply = await desktopRead(invoke<{ ok: boolean; result: T; code?: string; httpStatus?: number }>('plugin_data', { projectRoot, id, input }),
    '连接超时', timeout);
  if (id === 'dbhub' && reply?.ok === false && reply.code === 'PLUGIN_SQLITE_ACTIVE_WAL') throw new ActiveWalError();
  if (id === 'sentry-observability' && !reply?.ok) {
    const status = reply?.httpStatus;
    if (status === 401) throw new SentryReadError('Sentry HTTP 401 · 请检查全局只读 Token 是否有效。');
    if (status === 403) throw new SentryReadError('Sentry HTTP 403 · 请检查 event:read 权限和项目访问范围。');
    if (status === 404) throw new SentryReadError('Sentry HTTP 404 · 请检查根地址、组织和项目标识。');
    if (Number.isInteger(status)) throw new SentryReadError('Sentry HTTP ' + status + ' · 请检查服务状态。');
    if (reply?.code === 'PLUGIN_TIMEOUT') throw new SentryReadError('Sentry 请求超时，请稍后重试。');
    if (reply?.code === 'PLUGIN_DISABLED') throw new SentryReadError('请在全局配置中启用 Sentry。');
  }
  if (!reply?.ok || !reply.result) throw new Error('无法读取数据');
  return reply.result;
}

export function issueTodo(issue: Issue, summary: Summary, creationKey: string) {
  return { creationKey, title: issue.title.trim().slice(0, 200) || 'Sentry #' + issue.id,
    note: ['Sentry #' + issue.id + ' · ' + issue.project, '环境 · ' + (summary.environment || '未标注'),
      issue.url, summary.stack || '暂无堆栈信息'].join('\n') };
}

export function cellText(value: unknown) {
  return value === null ? 'NULL' : typeof value === 'object' ? JSON.stringify(value) : String(value);
}

export function sentryProjects(value: string) {
  return [...new Set(value.split(',').map(item => item.trim()).filter(item => /^[\w-]+$/.test(item)))];
}

export async function sentryConfig(projectRoot: string, value?: string) {
  const id = 'sentry-observability';
  const response = await invoke<{ ok: boolean; result: { values: { projectSlug?: string; boundProject?: string } } }>(
    value === undefined ? 'plugin_config_get' : 'plugin_config_set',
    { projectRoot, id, ...(value === undefined ? {} : { key: 'boundProject', value }) },
  );
  if (!response.ok) throw new Error('无法读取或保存 Sentry 项目绑定。');
  return response.result.values;
}
