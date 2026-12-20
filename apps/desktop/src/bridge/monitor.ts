import type { ActivePluginCall, ActivityEvent } from '@quiai/loom-protocol';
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

export interface TelemetryEventItem extends Pick<ActivityEvent, 'pluginId' | 'gate' | 'sourceMode'> {
  id: string;
  timestamp: string;
  caller: string;
  tool: string;
  files?: string[];
  durationMs?: number;
  errorCount?: number;
  warningCount?: number;
  status?: string;
  note?: string;
}

export interface TelemetrySnapshot {
  totalCalls?: number;
  avgLatencyMs?: number;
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
  taskId?: string;
  summary: string;
  status: 'open' | 'completed' | string;
  completedAt?: string;
  due?: string;
  updatedAt?: string;
  url?: string;
  tasklists: string[];
}

export interface FeishuTaskComment {
  id: string;
  content: string;
  createdAt?: string;
  creatorId?: string;
  creatorName?: string;
  replyToCommentId?: string;
}

export interface FeishuTaskDetail {
  guid: string;
  taskId?: string;
  summary: string;
  description?: string;
  status: string;
  url?: string;
  due?: string;
  completedAt?: string;
  createdAt?: string;
  updatedAt?: string;
  creatorName?: string;
  assignees: string[];
  followers: string[];
  comments: FeishuTaskComment[];
  memberNamesNeedAuthorization?: boolean;
}

export interface FeishuTaskListData {
  tasks: FeishuTaskSummary[];
  tasklists: Array<{ guid: string; name: string }>;
}

function formatFeishuTimestamp(raw: unknown): string | undefined {
  if (raw == null) return undefined;
  if (typeof raw === 'object' && 'timestamp' in (raw as Record<string, unknown>)) {
    return formatFeishuTimestamp((raw as Record<string, unknown>).timestamp);
  }
  const str = String(raw).trim();
  if (!str) return undefined;
  if (/^\d{10,13}$/.test(str)) {
    const ms = str.length === 10 ? Number(str) * 1000 : Number(str);
    const d = new Date(ms);
    if (!Number.isNaN(d.getTime())) {
      const pad = (n: number) => String(n).padStart(2, '0');
      return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
    }
  }
  return str;
}

function resolveFeishuPerson(raw: unknown, memberNames: Record<string, string>): string | undefined {
  if (!raw) return undefined;
  if (typeof raw === 'string') return memberNames[raw] || raw;
  if (typeof raw === 'object') {
    const obj = raw as Record<string, unknown>;
    const name = typeof obj.name === 'string' && obj.name.trim() ? obj.name.trim() : '';
    const id = typeof obj.id === 'string' ? obj.id : typeof obj.user_id === 'string' ? obj.user_id : '';
    if (name) return name;
    if (id && memberNames[id]) return memberNames[id];
    if (id) return id;
  }
  return undefined;
}

function isTauri(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
}

const syncedEvent = new Map<string, string>();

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

  async watchActivity(projectRoot: string, after?: number): Promise<{ revision: number; activeCalls: ActivePluginCall[] }> {
    const reply = JSON.parse(await invoke<string>('query_telemetry', { projectRoot, activityOnly: true, after }));
    const result = reply?.result;
    if (!reply?.ok || !Number.isSafeInteger(result?.revision) || !Array.isArray(result.activeCalls) ||
        !result.activeCalls.every((call: ActivePluginCall) =>
          typeof call?.caller === 'string' && typeof call.pluginId === 'string' && typeof call.toolName === 'string')) {
      throw new Error('实时调用状态不可用');
    }
    return result;
  },

  async queryTelemetry(projectRoot: string): Promise<TelemetrySnapshot> {
    if (!isTauri() || !projectRoot) return { totalCalls: 0, events: [] };
    const parsed = JSON.parse(await invoke<string>('query_telemetry', { projectRoot }));
    if (!parsed?.ok || !parsed?.result) throw new Error(parsed?.error?.message ?? '遥测查询失败');
    const raw = parsed.result as TelemetrySnapshot & { recentEvents?: TelemetryEventItem[] };
    const events = raw.events ?? raw.recentEvents ?? [];
    const newest = events[0]?.id;
    const lastSynced = syncedEvent.get(projectRoot);
    if (newest && lastSynced !== newest) {
      const previous = events.findIndex(event => event.id === lastSynced);
      const pending = previous < 0 ? events : events.slice(0, previous);
      try {
        await invoke('db_sync_telemetry', { projectRoot, eventsJson: JSON.stringify(pending) });
        syncedEvent.set(projectRoot, newest);
      } catch {
        // Keep live results available and retry on the next refresh.
      }
    }
    return { totalCalls: raw.totalCalls, avgLatencyMs: raw.avgLatencyMs, byCaller: raw.byCaller, events };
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
    const rawTasks = Array.isArray(data?.tasks) ? (data.tasks as Array<Record<string, unknown>>) : [];
    const rawTasklists = Array.isArray(data?.tasklists) ? (data.tasklists as Array<Record<string, unknown>>) : [];
    const tasklists = rawTasklists
      .map((tl) => ({
        guid: String(tl.guid ?? tl.tasklist_guid ?? tl.name ?? ''),
        name: String(tl.name ?? tl.guid ?? ''),
      }))
      .filter((tl) => tl.guid);

    const tasks: FeishuTaskSummary[] = rawTasks
      .map((item) => {
        const completedAt = formatFeishuTimestamp(item.completedAt ?? item.completed_at);
        const rawStatus = typeof item.status === 'string' ? item.status.toLowerCase() : '';
        const derivedStatus =
          rawStatus === 'completed' || rawStatus === 'done' || Boolean(completedAt)
            ? 'completed'
            : rawStatus || 'open';
        const rawListNames = Array.isArray(item.tasklists)
          ? (item.tasklists as unknown[])
              .map((entry) => {
                if (typeof entry === 'string') return entry;
                if (entry && typeof entry === 'object') {
                  const e = entry as Record<string, unknown>;
                  return String(e.name ?? e.tasklist_name ?? e.tasklist_guid ?? '');
                }
                return '';
              })
              .filter(Boolean)
          : [];
        return {
          guid: String(item.guid ?? item.task_guid ?? ''),
          taskId: typeof item.task_id === 'string' ? item.task_id : undefined,
          summary: String(item.summary ?? item.title ?? ''),
          status: derivedStatus,
          completedAt,
          due: formatFeishuTimestamp(item.due),
          updatedAt: formatFeishuTimestamp(item.updatedAt ?? item.updated_at),
          url: typeof item.url === 'string' ? item.url : undefined,
          tasklists: rawListNames,
        };
      })
      .filter((task) => task.guid);

    return { tasks, tasklists };
  },

  async showFeishuTask(taskGuid: string): Promise<FeishuTaskDetail> {
    if (!isTauri()) throw new Error('请在桌面端读取飞书任务详情。');
    const raw = await invoke<string>('feishu_tasks_read', {
      action: 'show',
      taskGuid,
      tasklist: null,
      status: null,
      allowComplete: null,
    });
    const parsed = JSON.parse(raw);
    if (parsed?.ok === false) throw new Error(parsed?.error?.message ?? '飞书任务详情读取失败');
    const data = (parsed?.data ?? parsed) as Record<string, unknown>;
    const task = (data?.task ?? data) as Record<string, unknown>;
    const memberNames =
      data?.memberNames && typeof data.memberNames === 'object'
        ? (data.memberNames as Record<string, string>)
        : {};

    const creatorName = resolveFeishuPerson(task.creator ?? task.origin, memberNames);
    const assignees: string[] = [];
    const followers: string[] = [];
    if (Array.isArray(task.members)) {
      for (const m of task.members as Array<Record<string, unknown>>) {
        const person = resolveFeishuPerson(m, memberNames);
        if (!person) continue;
        const role = String(m.role ?? '').toLowerCase();
        if (role === 'follower') {
          if (!followers.includes(person)) followers.push(person);
        } else {
          if (!assignees.includes(person)) assignees.push(person);
        }
      }
    }

    const rawComments = Array.isArray(data?.comments) ? (data.comments as Array<Record<string, unknown>>) : [];
    const comments: FeishuTaskComment[] = rawComments.map((c, idx) => ({
      id: String(c.id ?? idx),
      content: String(c.content ?? ''),
      createdAt: formatFeishuTimestamp(c.created_at ?? c.createdAt),
      creatorId:
        c.creator && typeof c.creator === 'object' ? String((c.creator as Record<string, unknown>).id ?? '') : undefined,
      creatorName: resolveFeishuPerson(c.creator, memberNames),
      replyToCommentId: typeof c.reply_to_comment_id === 'string' ? c.reply_to_comment_id : undefined,
    }));

    const completedAt = formatFeishuTimestamp(task.completed_at ?? task.completedAt);
    return {
      guid: String(task.guid ?? task.task_guid ?? taskGuid),
      taskId: typeof task.task_id === 'string' ? task.task_id : undefined,
      summary: String(task.summary ?? task.title ?? ''),
      description: typeof task.description === 'string' ? task.description.trim() : undefined,
      status: completedAt ? 'completed' : String(task.status ?? 'open'),
      url: typeof task.url === 'string' ? task.url : undefined,
      due: formatFeishuTimestamp(task.due),
      completedAt,
      createdAt: formatFeishuTimestamp(task.created_at ?? task.createdAt),
      updatedAt: formatFeishuTimestamp(task.updated_at ?? task.updatedAt),
      creatorName,
      assignees,
      followers,
      comments,
      memberNamesNeedAuthorization: Boolean(data?.memberNamesNeedAuthorization),
    };
  },

  async commentFeishuTask(taskGuid: string, comment: string): Promise<void> {
    if (!isTauri()) throw new Error('请在桌面端评论飞书任务。');
    await invoke<string>('feishu_tasks_comment', { taskGuid, comment });
  },
};
