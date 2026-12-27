import { Channel, invoke } from '@tauri-apps/api/core';

export type AgentAdapterId = 'claude-code' | 'antigravity' | 'codex' | 'cursor' | 'deepseek' | 'workbuddy';

export interface HarnessReport {
  enabled: boolean;
  project: string;
  agents: string[];
  errors: string[];
}

export interface PreflightReport {
  exists: boolean;
  hasVue: boolean;
  hasElectron: boolean;
  hasTauri: boolean;
  hasTsconfig: boolean;
}

export interface RuntimePrereqs {
  node?: boolean;
  npx?: boolean;
  uvx?: boolean;
  bundledSidecar?: boolean;
  externalMcp?: Record<string, { command: string; args: string[] }>;
}

export interface ProjectRuleFile {
  path: string;
  exists: boolean;
  bytes: number;
}

export interface ProjectRulesState {
  content: string;
  files: ProjectRuleFile[];
}

export interface ListeningPortEntry {
  command: string;
  pid: number;
  port: number;
  address: string;
}

export interface GitWorktreeEntry {
  path: string;
  branch: string;
}

export interface SafetySnapshotEntry {
  untrackedOmitted?: boolean;
  refName: string;
  label: string;
  sha: string;
}

export interface DesktopReleaseInfo {
  status: 'current' | 'unconfigured' | 'available' | 'ready';
  current: string;
  version?: string;
  notes?: string;
}

function isTauri(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
}

function ensureDesktop(feature: string) {
  if (!isTauri()) {
    throw new Error(`请在 QuiAI Loom 桌面端使用「${feature}」。`);
  }
}

let startupSync: Promise<HarnessReport> | undefined;

export const opsBridge = {
  startHarness(): Promise<HarnessReport> {
    startupSync ??= opsBridge.configureHarness('sync', '');
    return startupSync;
  },

  async detectInstalledAgents(): Promise<Record<AgentAdapterId, boolean>> {
    if (!isTauri()) {
      return { 'claude-code': false, antigravity: false, codex: false, cursor: false, deepseek: false, workbuddy: false };
    }
    return JSON.parse(await invoke<string>('detect_installed_agents')) as Record<AgentAdapterId, boolean>;
  },

  async configureHarness(
    action: 'status' | 'sync' | 'on' | 'off' | `connect:${string}` | `disconnect:${string}`,
    project: string,
    disabled = '',
  ): Promise<HarnessReport> {
    ensureDesktop('Harness 自动接入');
    // Settings may open while startup is still detecting and writing client files.
    if (startupSync) await startupSync.catch(() => undefined);
    return JSON.parse(await invoke<string>('configure_harness', { action, project, disabled })) as HarnessReport;
  },

  async runProjectPreflight(projectRoot: string): Promise<PreflightReport> {
    ensureDesktop('项目环境预检');
    return JSON.parse(await invoke<string>('run_project_preflight', { projectRoot })) as PreflightReport;
  },

  async detectRuntimePrereqs(): Promise<RuntimePrereqs> {
    if (!isTauri()) return { node: false, npx: false, uvx: false, bundledSidecar: false };
    return JSON.parse(await invoke<string>('detect_runtime_prereqs')) as RuntimePrereqs;
  },

  async readProjectRules(projectRoot: string): Promise<ProjectRulesState> {
    ensureDesktop('项目规则同步');
    return JSON.parse(await invoke<string>('read_project_rules', { projectRoot })) as ProjectRulesState;
  },

  async syncProjectRules(projectRoot: string, content: string, targets: string[]): Promise<string[]> {
    ensureDesktop('项目规则同步');
    const parsed = JSON.parse(await invoke<string>('sync_project_rules', { projectRoot, content, targets })) as {
      synced?: string[];
    };
    return parsed.synced ?? targets;
  },

  async scanListeningPorts(projectRoot?: string): Promise<ListeningPortEntry[]> {
    if (!isTauri()) return [];
    return JSON.parse(await invoke<string>('scan_listening_ports', { projectRoot: projectRoot || null })) as ListeningPortEntry[];
  },

  async killProcess(pid: number, projectRoot?: string): Promise<void> {
    ensureDesktop('进程管理');
    await invoke<string>('kill_process', { pid, projectRoot: projectRoot || null });
  },

  async listGitWorktrees(projectRoot: string): Promise<GitWorktreeEntry[]> {
    if (!isTauri() || !projectRoot) return [];
    return JSON.parse(await invoke<string>('list_git_worktrees', { projectRoot })) as GitWorktreeEntry[];
  },

  async listSafetySnapshots(projectRoot: string): Promise<SafetySnapshotEntry[]> {
    if (!isTauri() || !projectRoot) return [];
    return JSON.parse(await invoke<string>('list_safety_snapshots', { projectRoot })) as SafetySnapshotEntry[];
  },

  async createSafetySnapshot(projectRoot: string, label: string): Promise<SafetySnapshotEntry> {
    ensureDesktop('安全快照');
    const parsed = JSON.parse(await invoke<string>('create_safety_snapshot', { projectRoot, label })) as SafetySnapshotEntry;
    return { ...parsed, label, sha: parsed.sha.slice(0, 7) };
  },

  async checkDesktopUpdate(): Promise<DesktopReleaseInfo> {
    if (!isTauri()) return { status: 'unconfigured', current: 'dev' };
    return invoke<DesktopReleaseInfo>('check_desktop_update');
  },

  async downloadDesktopUpdate(
    version: string,
    onProgress: (p: { received: number; total?: number }) => void,
  ): Promise<void> {
    ensureDesktop('软件更新');
    const progress = new Channel<{ received: number; total?: number }>();
    progress.onmessage = onProgress;
    await invoke('download_desktop_update', { version, progress });
  },

  async configureDeepSeek(projectRoot: string, disabled = '', externalMcp = ''): Promise<string> {
    ensureDesktop('DeepSeek 接入');
    const raw = await invoke<string>('configure_deepseek', {
      projectRoot,
      disabled,
      externalMcp: externalMcp || null,
    });
    const receipt = JSON.parse(raw) as { ok?: boolean; launchCommand?: string };
    if (!receipt.ok || typeof receipt.launchCommand !== 'string') {
      throw new Error('未收到 DeepSeek 启动命令');
    }
    return receipt.launchCommand;
  },

  async hideToTray(): Promise<void> {
    if (!isTauri()) return;
    await invoke('hide_main_to_tray');
  },

  async updateTrayStatus(statusText: string): Promise<void> {
    if (!isTauri()) return;
    await invoke('update_tray_status', { statusText }).catch(() => undefined);
  },

  async restartDesktopUpdate(version: string): Promise<void> {
    ensureDesktop('软件更新');
    await invoke('restart_desktop_update', { version });
  },
};
