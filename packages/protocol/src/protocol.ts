import type { ActivePluginCall } from './plugin-market.js';

/**
 * IPC 通信协议（NDJSON over Unix Domain Socket / Windows Named Pipe）
 * 每条消息为单行 JSON + '\n'，确保毫秒级无缓冲开销。
 */

export type AgentCaller =
  | 'deepseek'
  | 'workbuddy'
  | 'codex'
  | 'antigravity'
  | 'claude-code'
  | 'cursor'
  | 'cli'
  | 'mcp'
  | 'hook-cli'
  | 'desktop'
  | 'unknown';

import type { FeishuTaskMethod } from './feishu-tasks.js';

export type IpcMethod =
  | 'plugin_command'
  | 'feishu_table_command'
  | FeishuTaskMethod
  | 'health'
  | 'get_telemetry'
  | 'get_project_context'
  | 'get_file_impact'
  | 'check_ipc_bridge'
  | 'create_snapshot'
  | 'list_tasks'
  | 'get_task_packet'
  | 'manage_task_version'
  | 'list_sources'
  | 'global_sources'
  | 'save_source'
  | 'delete_source'
  | 'read_live_source'
  | 'read_lanhu_snapshot'
  | 'lanhu_catalog'
  | 'source_prompt_context'
  | 'pull_source'
  | 'document_login'
  | 'report_back_source'
  | 'list_all_todos'
  | 'list_todos'
  | 'add_todo'
  | 'add_todo_once'
  | 'update_todo'
  | 'update_todo_status'
  | 'delete_todo'
  | 'get_repo_map'
  | 'read_code_skeleton'
  | 'generate_release_notes'
  | 'list_file_locks'
  | 'check_file_locks'
  | 'acquire_file_locks'
  | 'release_file_locks'
  | 'scan_branch_overlaps'
  | 'graphify_gate'
  | 'plugin_gate'
  | 'shutdown';

export interface IpcRequest<P = unknown> {
  id: string;
  method: IpcMethod;
  params?: P;
}

export interface IpcError {
  code: string;
  message: string;
  incomplete?: true;
}

export interface IpcResponse<R = unknown> {
  id: string;
  ok: boolean;
  result?: R;
  error?: IpcError;
}

export interface DaemonHealthResult {
  todoScope?: 'global';
  scope?: 'project' | 'global';
  ipcMethods?: IpcMethod[];
  lanhuCatalogActions?: string[];
  runtimePath?: string;
  pid: number;
  projectRoot: string;
  projectHash: string;
  shadowDir: string;
  socketPath: string;
  uptimeMs: number;
}

export interface ActivityEvent {
  id: string;
  timestamp: string;
  caller: AgentCaller;
  tool: string;
  files: string[];
  durationMs: number;
  errorCount: number;
  warningCount: number;
  /** Set only when the event is attributed to a specific plugin. */
  pluginId?: string;
  gate?: { phase: 'session_start' | 'user_prompt'; pluginIds: string[] };
  sourceMode?: 'document' | 'snapshot' | 'plugin';
  status: 'ok' | 'errors' | 'blocked';
  note?: string;
}

export interface TelemetrySnapshot {
  activeCalls?: ActivePluginCall[];
  totalCalls: number;
  avgLatencyMs: number;
  byCaller: Record<string, number>;
  recentEvents: ActivityEvent[];
}

export interface ProjectContextSummary {
  projectName: string;
  projectRoot: string;
  frameworks: string[];
  keyDependencies: Record<string, string>;
  pathAliases: Record<string, string[]>;
  scripts: string[];
  compactText: string;
}
