export type AsyncState<T> =
  | { status: 'idle' }
  | { status: 'loading' }
  | { status: 'ready'; data: T }
  | { status: 'empty'; message?: string }
  | { status: 'error'; error: string };

export interface DaemonHealth {
  online: boolean;
  version?: string;
  endpoint?: string;
  raw?: unknown;
}

export interface TodoAttachmentItem {
  id: string;
  name?: string;
  mimeType?: string;
  path?: string;
  previewPath?: string;
  previewUrl?: string;
}

export interface TodoItem {
  id: string;
  title: string;
  done: boolean;
  revision?: number;
  priority?: string;
  note?: string;
  contentHtml?: string;
  attachments?: TodoAttachmentItem[];
  createdAt?: string;
  source?: string;
  status?: string;
}

export interface TodoGroup {
  projectRoot: string;
  workspace: string;
  todos: TodoItem[];
  error?: string;
}

export interface SourceItem {
  alias: string;
  kind: string;
  url: string;
  purpose?: string;
  updatedAt?: string;
  libraryId?: string;
}

export interface FeishuTaskItem {
  guid: string;
  summary: string;
  completed: boolean;
  due?: string;
}

export interface PluginItem {
  id: string;
  name: string;
  version?: string;
  tier: 'builtin' | 'external';
  enabled?: boolean;
  description?: string;
}

export interface PortItem {
  port: number;
  pid?: number;
  process?: string;
  address?: string;
}

export interface WorktreeItem {
  path: string;
  branch?: string;
  head?: string;
}

export interface DiagnosticsSummary {
  ok: boolean;
  compactText?: string;
  errorCount: number;
  warningCount: number;
  raw?: unknown;
}
