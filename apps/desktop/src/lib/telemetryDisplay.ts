export function callerDisplayName(caller: string): string {
  const key = caller.trim().toLowerCase();
  if (key === 'antigravity' || key === 'gemini') return 'Antigravity';
  if (key === 'codex') return 'Codex';
  if (key === 'claude-code' || key === 'claude') return 'Claude Code';
  if (key === 'cursor') return 'Cursor';
  if (key === 'deepseek') return 'DeepSeek';
  if (key === 'desktop') return '桌面端';
  if (key === 'hook-cli') return 'Git Hook';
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

export function formatTokens(tokens: number): string {
  if (!Number.isFinite(tokens) || tokens <= 0) return '0';
  if (tokens >= 1_000_000_000) return `${(tokens / 1_000_000_000).toFixed(2).replace(/\.?0+$/, '')}B`;
  if (tokens >= 1_000_000) return `${(tokens / 1_000_000).toFixed(2).replace(/\.?0+$/, '')}M`;
  if (tokens >= 1_000) return `${(tokens / 1_000).toFixed(1).replace(/\.?0+$/, '')}K`;
  return String(Math.round(tokens));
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
  get_diagnostics: '实时诊断（Lint + 类型）',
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
  plugin_gate: '全插件会话门禁',
  graphify_gate: 'Graphify 会话门禁',
};

export function toolDisplayName(tool: string): string {
  return TOOL_LABELS[tool] ?? tool;
}
