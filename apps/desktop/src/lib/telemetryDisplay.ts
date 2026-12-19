import type { TelemetryEventItem } from '@/bridge/monitor';

export const PLUGIN_FALLBACK_NAMES: Record<string, string> = {
  'frontend-lint': 'Oxlint 代码检查',
  'frontend-typecheck': 'TypeScript / Vue 类型',
  'lanhu-design': '蓝湖原型',
  'quiteer-plugin-feishu-tables': '飞书 CLI',
  'ai-harness': 'AI 接入',
  'git-safety': 'Git 安全',
  'port-radar': '端口雷达',
  'sentry-observability': 'Sentry',
  dbhub: 'DBHub',
  codegraph: 'CodeGraph CLI',
  graphify: 'Graphify',
  context7: 'Context7',
  'web-electron-verify': 'Playwright 验收',
  'quiteer-pilot': 'Quiteer Pilot',
};

export function callerDisplayName(caller: string): string {
  const key = caller.trim().toLowerCase();
  if (key === 'antigravity' || key === 'gemini') return 'Antigravity';
  if (key === 'codex') return 'Codex';
  if (key === 'claude-code' || key === 'claude') return 'Claude Code';
  if (key === 'cursor') return 'Cursor';
  if (key === 'deepseek') return 'DeepSeek';
  if (key === 'desktop') return '桌面端';
  if (key === 'hook-cli') return 'Git Hook';
  if (key === 'mcp') return 'MCP（客户端未知）';
  if (key === 'workbuddy') return 'WorkBuddy';
  if (key === 'cli') return 'CLI';
  if (key === 'unknown') return '其他';
  return caller || '未知来源';
}

export function callerLogoSrc(caller: string): string | null {
  const key = caller.trim().toLowerCase();
  if (key === 'antigravity' || key === 'gemini') return '/clients/antigravity.svg';
  if (key === 'claude-code' || key === 'claude') return '/clients/claude-code.svg';
  if (key === 'codex') return '/clients/codex.svg';
  if (key === 'cursor') return '/clients/cursor.svg';
  if (key === 'deepseek') return '/clients/deepseek.svg';
  if (key === 'workbuddy') return '/clients/workbuddy.svg';
  if (key === 'desktop') return '/logo-mark.svg';
  return null;
}

export function callerDotClass(caller: string): string {
  const key = caller.trim().toLowerCase();
  if (key === 'codex') return 'bg-emerald-500';
  if (key === 'antigravity' || key === 'gemini') return 'bg-blue-500';
  if (key === 'claude-code' || key === 'claude') return 'bg-amber-500';
  if (key === 'cursor') return 'bg-purple-500';
  if (key === 'desktop') return 'bg-zinc-500';
  return 'bg-sky-500';
}

export function formatEventTime(iso: string): string {
  try {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return iso;
    const now = new Date();
    const sameDay =
      d.getFullYear() === now.getFullYear() &&
      d.getMonth() === now.getMonth() &&
      d.getDate() === now.getDate();
    return sameDay
      ? d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false })
      : `${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')} ${d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false })}`;
  } catch {
    return iso;
  }
}

const TOOL_LABELS: Record<string, string> = {
  get_diagnostics: '读取代码诊断',
  trigger_lint: '增量 Lint 扫描',
  get_project_context: '项目技术栈速查',
  get_repo_map: '仓库目录与导出骨架',
  read_code_skeleton: '读取代码结构骨架',
  get_file_impact: '文件影响面分析',
  check_ipc_bridge: 'IPC 通信桥校验',
  create_snapshot: '创建 Git 安全快照',
  list_todos: '读取工作区待办',
  add_todo: '新增工作区待办',
  update_todo: '更新工作区待办',
  update_todo_status: '更新待办状态',
  delete_todo: '删除工作区待办',
  list_sources: '列出外部数据源',
  pull_source: '拉取外部数据源',
  report_back_source: '回写外部数据源',
  get_task_packet: '读取任务包详情',
  list_file_locks: '查看文件互斥锁',
  release_file_locks: '释放文件互斥锁',
  scan_branch_overlaps: '分支文件重叠扫描',
  generate_release_notes: '生成 QA 回归清单',
  config_hot_reload: '配置热重载',
  plugin_gate: '生成会话门禁',
  list_tasks: '列出任务包',
  list_feishu_tasks: '列出飞书任务',
  get_feishu_task: '读取飞书任务',
  claim_feishu_task: '认领飞书任务',
  report_feishu_task: '回报飞书任务进度',
  feishu_list: '列出表格记录',
  feishu_create: '新增表格记录',
  feishu_update: '更新表格记录',
  feishu_delete: '删除表格记录',
  feishu_pull: '拉取飞书表格',
  'feishu_report-back': '回写飞书表格',
  acquire_file_locks: '申请文件锁',
  check_file_locks: '检查文件锁冲突',
  file_lock_blocked: '申请文件锁',
  dbhub_schema: '查询数据库结构',
  sentry_list_issues: '查询 Sentry 异常',
  sentry_get_crash_packet: '读取崩溃现场',
  sentry_release_regressions: '检查发版回归',
  'tools/list': '列出 MCP 工具',
  graphify_gate: 'Graphify 会话门禁',
};

export function toolDisplayName(tool: string): string {
  return Object.hasOwn(TOOL_LABELS, tool) ? TOOL_LABELS[tool] : tool;
}

const CORE_TOOLS = new Set([
  'plugin_gate', 'graphify_gate', 'get_diagnostics', 'get_project_context', 'get_repo_map',
  'read_code_skeleton', 'get_file_impact', 'check_ipc_bridge', 'config_hot_reload',
  'list_tasks', 'get_task_packet', 'list_sources', 'generate_release_notes', 'list_todos',
  'add_todo', 'update_todo', 'update_todo_status', 'delete_todo',
]);

export function averageDuration(events: TelemetryEventItem[]): number | undefined {
  const measured = events.flatMap(ev => ev.durationMs == null ? [] : [ev.durationMs]);
  if (!measured.length) return undefined;
  return Math.round(measured.reduce((sum, ms) => sum + ms, 0) / measured.length);
}

export function eventOwner(ev: TelemetryEventItem): string {
  if (ev.pluginId) return ev.pluginId;
  if (ev.sourceMode === 'document' || ev.sourceMode === 'snapshot' || CORE_TOOLS.has(ev.tool)) return 'Loom 内置';
  if (ev.tool === 'trigger_lint' && ev.status === 'blocked') return 'Loom 内置';
  return '归属未记录';
}

export function eventAction(ev: TelemetryEventItem): string {
  if (ev.tool === 'plugin_gate' && (ev.gate?.phase === 'user_prompt' || ev.note?.startsWith('keyword:'))) {
    return '匹配数据源关键词';
  }
  if (ev.pluginId === 'codegraph') {
    const actions: Record<string, string> = {
      build: '构建代码图谱', sync: '增量更新图谱', status: '检查索引状态', query: '搜索代码符号',
      callers: '查询上游调用', callees: '查询下游调用', impact: '分析影响范围',
    };
    return actions[ev.tool] ?? ev.tool;
  }
  if (ev.sourceMode === 'snapshot') return '读取蓝湖本地快照';
  if (ev.sourceMode === 'document') return '读取文档';
  return toolDisplayName(ev.tool);
}

export function eventResult(ev: TelemetryEventItem, pluginName: (id: string) => string): string {
  const note = ev.note ?? '';
  if (ev.tool === 'plugin_gate') {
    const session = /^session: (\d+) gates \((.*)\)$/.exec(note);
    const legacy = session?.[2].replace(/ \+\d+$/, '') ?? (note.startsWith('keyword:') ? note.slice(8) : '');
    const ids = ev.gate?.pluginIds ?? legacy.split(',').map(id => id.trim()).filter(Boolean);
    if (ids.length) {
      const count = !ev.gate && session ? Number(session[1]) : ids.length;
      const missing = count > ids.length ? `（旧记录缺少 ${count - ids.length} 项）` : '';
      const match = ev.gate?.phase === 'user_prompt' || note.startsWith('keyword:');
      return `${match ? '命中' : '声明'} ${count} 项${missing} · ${ids.map(pluginName).join('、')}`;
    }
  }
  const parts = [...(ev.files ?? [])];
  if (note) {
    const labels: Record<string, string> = {
      list_sources: note.replace(/^(\d+) sources$/, '$1 个数据源'),
      list_todos: note.replace(/^(\d+) pending$/, '$1 条未完成'),
      list_tasks: note.replace(/^(\d+) tasks$/, '$1 个任务包'),
      get_file_impact: note.replace(/^(\d+) importers$/, '$1 个引用方'),
      check_ipc_bridge: note.replace(/^(\d+) aligned$/, '已对齐 $1 项'),
      generate_release_notes: note.replace(/^(\d+) files$/, '$1 个文件'),
    };
    parts.push(labels[ev.tool] ?? note);
  }
  if (ev.tool === 'get_diagnostics' && ev.errorCount != null && ev.warningCount != null) {
    parts.push(`${ev.errorCount} 错误 · ${ev.warningCount} 警告`);
  }
  return parts.join(' · ') || '—';
}
