import { reactive, shallowRef } from 'vue';
import { Channel, invoke } from '@tauri-apps/api/core';
import { isTauriRuntime } from '../composables/useShadowBridge';

export const runtimeChecks: Record<string, string[]> = {
  dbhub: ['dbhub'], context7: ['mcp'], graphify: ['graphify'],
  'web-electron-verify': ['playwright-cli', 'chrome-devtools-mcp'],
};

interface Resource {
  id: string;
  target: string;
  version?: string;
  previous?: string;
  available?: string;
  bytes?: number;
  update: boolean;
}
type Action = 'install' | 'rollback' | 'check' | 'status';
type Progress = { stage: 'download' | 'extract' | 'verify'; percent?: number };

// Component versions are shared across workspaces. Keep progress when navigating between cards and details.
export const resources = shallowRef<Resource[]>([]);
export const resourceTask = shallowRef<{ id: string; action: Action; text: string }>();
export const resourceNotes = reactive<Record<string, { error: boolean; text: string }>>({});
export const resourceChanged = shallowRef<{ id: string }>();
export const resourceReadError = shallowRef('');

export async function manageResource(action: Action, id = '') {
  if (!isTauriRuntime() || resourceTask.value) return;
  const labels = { install: '正在连接 GitHub…', check: '正在检查更新…', rollback: '正在回退…', status: '正在读取组件…' };
  const task = { id, action, text: labels[action] };
  resourceTask.value = task;
  delete resourceNotes[id];
  let progress: Channel<string> | undefined;
  try {
    if (action === 'install') {
      progress = new Channel<string>((message) => {
        if (resourceTask.value?.id !== id || resourceTask.value.action !== 'install') return;
        const data = JSON.parse(message) as Progress;
        resourceTask.value = { id, action, text: data.stage === 'download' ? '正在下载 ' + data.percent + '%'
          : data.stage === 'verify' ? '校验通过，正在解压…' : '正在安装…' };
      });
    }
    const raw = await invoke<string>('plugin_resources', {
      action, id: action === 'install' || action === 'rollback' ? id : null, progress: progress ?? null,
    });
    const reply = JSON.parse(raw);
    if (!reply.ok || !Array.isArray(reply.items)) throw new Error(reply.message || '组件状态读取失败。');
    resourceReadError.value = '';
    resources.value = reply.items;
    if (action === 'check') {
      const item = resources.value.find(r => r.id === id);
      resourceNotes[id] = { text: item?.update ? '有可用更新' : item?.version ? '已是最新版本' : '已刷新组件列表', error: false };
    } else if (action !== 'status') {
      resourceChanged.value = { id };
    }
  } catch (err) {
    const text = err instanceof Error ? err.message : String(err);
    if (action === 'status') resourceReadError.value = text;
    else resourceNotes[id] = { error: true, text };
  } finally {
    resourceTask.value = undefined;
  }
}

export async function cancelResource(id: string) {
  if (resourceTask.value?.id !== id || resourceTask.value.action !== 'install') return;
  try {
    await invoke('plugin_resources', { action: 'cancel', id, progress: null });
  } catch (err) {
    if (resourceTask.value?.id === id) resourceNotes[id] = { text: String(err), error: true };
  }
}
