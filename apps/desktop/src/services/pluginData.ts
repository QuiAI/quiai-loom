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

export async function pluginData<T>(projectRoot: string, id: 'dbhub' | 'sentry-observability',
  input: Record<string, unknown>, timeout = 35000): Promise<T> {
  const reply = await desktopRead(invoke<{ ok: boolean; result: T; code?: string }>('plugin_data', { projectRoot, id, input }),
    '连接超时', timeout);
  if (id === 'dbhub' && reply?.ok === false && reply.code === 'PLUGIN_SQLITE_ACTIVE_WAL') throw new ActiveWalError();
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
