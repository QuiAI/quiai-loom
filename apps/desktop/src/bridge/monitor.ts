import { invoke } from '@tauri-apps/api/core';

export interface DiagnosticItem {
  file?: string;
  line?: number;
  column?: number;
  severity?: string;
  rule?: string;
  message: string;
}

export interface DiagnosticsResult {
  errorCount?: number;
  warningCount?: number;
  diagnostics?: DiagnosticItem[];
  engineStatus?: {
    lint?: { name: string; active: boolean; status: string };
    typecheck?: { name: string; active: boolean; status: string; hasVerifiedResult?: boolean };
  };
}

export interface TelemetryEventItem {
  id: string;
  timestamp: string;
  caller: string;
  tool: string;
  files?: string[];
  durationMs?: number;
  errorCount?: number;
  warningCount?: number;
  estimatedTokensSaved?: number;
  status?: string;
  note?: string;
}

export interface TelemetrySnapshot {
  totalCalls?: number;
  avgLatencyMs?: number;
  totalTokensSaved?: number;
  estimatedTokensSaved?: number;
  byCaller?: Record<string, number>;
  events?: TelemetryEventItem[];
}

export interface FileLockEntry {
  file: string;
  sessionId: string;
  caller: string;
  taskHint?: string;
  acquiredAt: string;
  expiresAt: number;
}

export interface BranchOverlapEntry {
  file: string;
  branches: string[];
}

export interface TaskPacketListItem {
  taskId: string;
  sourcePlugin?: string;
  title?: string;
  estimatedTokens?: number;
  createdAt?: string;
}

export interface AgentTaskPacket {
  taskId: string;
  sourcePlugin?: string;
  title?: string;
  compactPrompt?: string;
  content?: string;
}

export interface StartupSelfCheckItem {
  id: string;
  label: string;
  ok: boolean;
  detail: string;
}

export interface StartupSelfCheckResult {
  ok: boolean;
  checkedAt: string;
  items: StartupSelfCheckItem[];
}

export interface DbStats {
  path: string;
  sizeBytes: number;
  settingsCount: number;
  workspacesCount: number;
  telemetryCount: number;
  runtimeLogsCount: number;
  todosCount: number;
}

export interface FeishuTaskSummary {
  guid: string;
  summary: string;
  completedAt?: string;
  due?: string;
  url?: string;
}

export interface FeishuTaskListData {
  tasks: FeishuTaskSummary[];
  tasklists: Array<{ guid: string; name: string }>;
}

function isTauri(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
}

export const monitorBridge = {
  async queryDiagnostics(projectRoot: string): Promise<DiagnosticsResult> {
    if (!isTauri() || !projectRoot) return { errorCount: 0, warningCount: 0, diagnostics: [] };
    const parsed = JSON.parse(await invoke<string>('query_diagnostics', { projectRoot, files: [] }));
    if (!parsed?.ok || !parsed?.result) throw new Error(parsed?.error?.message ?? '诊断查询失败');
    // The daemon reports counts under `summary`; older builds used top-level fields.
    const raw = parsed.result as DiagnosticsResult & {
      summary?: { errorCount?: number; warningCount?: number };
    };
    const summary = raw.summary ?? {};
    return {
      errorCount: typeof raw.errorCount === 'number' ? raw.errorCount : Number(summary.errorCount) || 0,
      warningCount: typeof raw.warningCount === 'number' ? raw.warningCount : Number(summary.warningCount) || 0,
      diagnostics: Array.isArray(raw.diagnostics) ? raw.diagnostics : [],
      engineStatus: raw.engineStatus,
    };
  },

  async triggerLint(projectRoot: string): Promise<void> {
    if (!isTauri() || !projectRoot) return;
    const reply = JSON.parse(await invoke<string>('trigger_lint', { projectRoot, files: [] }));
    if (!reply?.ok || !reply?.result) throw new Error(reply?.error?.message ?? '未收到 Lint 结果');
    if (reply.result.lintFailure) throw new Error(String(reply.result.lintFailure));
  },

  async dbQueryTelemetryHistory(projectRoot?: string, limit = 500): Promise<TelemetryEventItem[]> {
    if (!isTauri()) return [];
    try {
      const raw = await invoke<string>('db_query_telemetry_history', {
        projectRoot: projectRoot || null,
        limit,
      });
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? (parsed as TelemetryEventItem[]) : [];
    } catch {
      return [];
    }
  },

  async queryTelemetry(projectRoot: string): Promise<TelemetrySnapshot> {
    if (!isTauri() || !projectRoot) return { totalCalls: 0, estimatedTokensSaved: 0, events: [] };
    const parsed = JSON.parse(await invoke<string>('query_telemetry', { projectRoot }));
    if (!parsed?.ok || !parsed?.result) throw new Error(parsed?.error?.message ?? '遥测查询失败');
    // The daemon snapshot uses `totalTokensSaved` / `recentEvents`.
    const raw = parsed.result as TelemetrySnapshot & {
      totalTokensSaved?: number;
      recentEvents?: TelemetryEventItem[];
    };
    return {
      totalCalls: raw.totalCalls,
      estimatedTokensSaved: raw.estimatedTokensSaved ?? raw.totalTokensSaved ?? 0,
      events: raw.events ?? raw.recentEvents ?? [],
    };
  },

  async queryFileLocks(projectRoot: string): Promise<FileLockEntry[]> {
    if (!isTauri() || !projectRoot) return [];
    const parsed = JSON.parse(await invoke<string>('query_file_locks', { projectRoot }));
    if (parsed?.ok !== true || !Array.isArray(parsed.result?.locks)) {
      throw new Error(parsed?.error?.message ?? '未收到文件锁查询结果');
    }
    return parsed.result.locks as FileLockEntry[];
  },

  async unlockFileLock(projectRoot: string, file?: string, all = false): Promise<void> {
    if (!isTauri() || !projectRoot) return;
    const reply = JSON.parse(await invoke<string>('unlock_file_lock', { projectRoot, file: file ?? null, all }));
    if (reply?.ok !== true) throw new Error(reply?.error?.message ?? '释放文件锁失败');
  },

  async queryBranchOverlaps(projectRoot: string): Promise<{ files: BranchOverlapEntry[]; warnings: string[] }> {
    if (!isTauri() || !projectRoot) return { files: [], warnings: [] };
    try {
      const reply = JSON.parse(await invoke<string>('query_branch_overlaps', { projectRoot }));
      return {
        files: Array.isArray(reply?.result?.overlappingFiles) ? (reply.result.overlappingFiles as BranchOverlapEntry[]) : [],
        warnings: Array.isArray(reply?.result?.warnings) ? (reply.result.warnings as string[]) : [],
      };
    } catch (err) {
      return { files: [], warnings: [err instanceof Error ? err.message : String(err)] };
    }
  },

  async queryTasks(projectRoot: string): Promise<TaskPacketListItem[]> {
    if (!isTauri() || !projectRoot) return [];
    const parsed = JSON.parse(await invoke<string>('query_tasks', { projectRoot }));
    return parsed?.ok && Array.isArray(parsed.result) ? (parsed.result as TaskPacketListItem[]) : [];
  },

  async queryTaskPacket(projectRoot: string, taskId: string): Promise<AgentTaskPacket | null> {
    if (!isTauri() || !projectRoot) return null;
    const parsed = JSON.parse(await invoke<string>('query_task_packet', { projectRoot, taskId }));
    return parsed?.ok && parsed.result ? (parsed.result as AgentTaskPacket) : null;
  },

  async runStartupSelfCheck(): Promise<StartupSelfCheckResult> {
    if (!isTauri()) {
      return { ok: true, checkedAt: new Date().toLocaleTimeString(), items: [] };
    }
    const parsed = JSON.parse(await invoke<string>('run_startup_self_check')) as {
      ok: boolean;
      items: StartupSelfCheckItem[];
    };
    return {
      ok: Boolean(parsed.ok),
      items: Array.isArray(parsed.items) ? parsed.items : [],
      checkedAt: new Date().toLocaleTimeString(),
    };
  },

  async dbGetAllSettings(): Promise<Record<string, string>> {
    if (!isTauri()) return {};
    return JSON.parse(await invoke<string>('db_get_all_settings')) as Record<string, string>;
  },

  async dbSetSetting(key: string, value: string): Promise<void> {
    if (!isTauri()) return;
    await invoke('db_set_setting', { key, value });
  },

  async dbGetStats(): Promise<DbStats | null> {
    if (!isTauri()) return null;
    try {
      return JSON.parse(await invoke<string>('db_get_stats')) as DbStats;
    } catch {
      return null;
    }
  },

  async listFeishuTasks(tasklist?: string, status?: string): Promise<FeishuTaskListData> {
    if (!isTauri()) throw new Error('请在桌面端读取飞书任务。');
    const raw = await invoke<string>('feishu_tasks_read', {
      action: 'list',
      tasklist: tasklist || null,
      status: status || null,
    });
    const parsed = JSON.parse(raw);
    if (parsed?.ok === false) throw new Error(parsed?.error?.message ?? '飞书任务读取失败');
    const data = parsed?.data ?? parsed;
    // The CLI returns `task_guid` / `title`; the desktop panel uses `guid` / `summary`.
    const rawTasks = Array.isArray(data?.tasks) ? (data.tasks as Array<Record<string, unknown>>) : [];
    const tasks: FeishuTaskSummary[] = rawTasks
      .map((item) => ({
        guid: String(item.guid ?? item.task_guid ?? ''),
        summary: String(item.summary ?? item.title ?? ''),
        completedAt: typeof item.completedAt === 'string' ? item.completedAt : undefined,
        due: typeof item.due === 'string' ? item.due : undefined,
        url: typeof item.url === 'string' ? item.url : undefined,
      }))
      .filter((task) => task.guid);
    return {
      tasks,
      tasklists: Array.isArray(data?.tasklists) ? (data.tasklists as Array<{ guid: string; name: string }>) : [],
    };
  },

  async commentFeishuTask(taskGuid: string, comment: string): Promise<void> {
    if (!isTauri()) throw new Error('请在桌面端评论飞书任务。');
    await invoke<string>('feishu_tasks_comment', { taskGuid, comment });
  },
};
