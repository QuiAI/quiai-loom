import { invoke } from '@tauri-apps/api/core';
import type { AsyncState } from './types';

function errText(err: unknown): string {
  return err instanceof Error ? err.message : typeof err === 'string' ? err : JSON.stringify(err) ?? '本地调用出错';
}

function record(raw: unknown): Record<string, unknown> | undefined {
  return raw !== null && typeof raw === 'object' && !Array.isArray(raw)
    ? raw as Record<string, unknown> : undefined;
}

async function parseInvoke(command: string, args?: Record<string, unknown>): Promise<Record<string, unknown>> {
  const raw = await invoke<unknown>(command, args);
  const obj = record(typeof raw === 'string' ? JSON.parse(raw) : raw);
  if (!obj) throw new Error('本地服务返回结构无效');
  if (obj.ok === false) {
    const msg = record(obj.error)?.message ?? obj.message ?? obj.error;
    throw new Error(typeof msg === 'string' ? msg : '本地服务未确认操作');
  }
  return obj;
}

const names: Readonly<Record<string, string>> = {
  'claude-code': 'Claude Code', antigravity: 'Antigravity', codex: 'Codex',
  cursor: 'Cursor', deepseek: 'DeepSeek', workbuddy: 'WorkBuddy',
};

export interface DetectedAgent {
  id: string;
  name: string;
  installed: boolean;
  configured?: boolean;
}

export const harnessBridge = {
  async detectAgents(): Promise<AsyncState<DetectedAgent[]>> {
    try {
      const raw = await parseInvoke('detect_installed_agents');
      const rows = Object.entries(raw);
      if (!rows.length || !rows.every(([, installed]) => typeof installed === 'boolean')) {
        throw new Error('AI Harness 检测返回格式无效');
      }
      return { status: 'ready', data: rows.map(([id, installed]) => ({
        id, name: names[id] ?? id, installed: installed === true,
      })) };
    } catch (err) {
      return { status: 'error', error: errText(err) };
    }
  },

  async syncHarness(project: string): Promise<void> {
    if (!project) throw new Error('请先在设置的 AI 接入页选择项目目录');
    const status = await parseInvoke('configure_harness', { action: 'status', project, disabled: '' });
    const disabled = status.disabled ?? [];
    if (!Array.isArray(disabled) || !disabled.every(agent => typeof agent === 'string')) {
      throw new Error('未能读取客户端禁用配置，不会覆盖现有设置。');
    }
    const result = await parseInvoke('configure_harness', { action: 'sync', project, disabled: disabled.join(',') });
    if (Array.isArray(result.errors) && result.errors.length) {
      throw new Error('同步未全部完成：' + result.errors.filter(e => typeof e === 'string').join('；'));
    }
    if (result.enabled !== true || result.project !== project || !Array.isArray(result.agents)) {
      throw new Error('本地服务未确认当前项目目录已同步。请检查接入状态。');
    }
  },

  async runPreflight(projectRoot: string): Promise<AsyncState<unknown>> {
    try {
      if (!projectRoot) throw new Error('请先在设置的 AI 接入页选择项目目录');
      const data = await parseInvoke('run_project_preflight', { projectRoot });
      if (data.exists !== true) throw new Error('未确认项目目录路径可用');
      return { status: 'ready', data };
    } catch (err) {
      return { status: 'error', error: errText(err) };
    }
  },

  async readRules(projectRoot: string): Promise<AsyncState<string>> {
    try {
      const raw = await parseInvoke('read_project_rules', { projectRoot });
      if (typeof raw.content !== 'string' || !Array.isArray(raw.files)) {
        throw new Error('规则读取返回结构无效');
      }
      if (!raw.content.trim()) return { status: 'empty', message: '未读到可显示的全局规则内容' };
      return { status: 'ready', data: raw.content };
    } catch (err) {
      return { status: 'error', error: errText(err) };
    }
  },

  async checkDesktopUpdate(): Promise<AsyncState<Record<string, unknown>>> {
    try {
      const raw = await parseInvoke('check_desktop_update');
      if (typeof raw.status !== 'string') throw new Error('更新检查返回结构无效');
      return { status: 'ready', data: raw };
    } catch (err) {
      return { status: 'error', error: errText(err) };
    }
  },
};
