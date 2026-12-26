import { pluginDirectory } from '@/lib/pluginDirectories';
import type { PluginDoctorCheck } from '@quiai/loom-protocol';
import { useEffect, useState } from 'react';
import { Download } from 'lucide-react';
import { create } from 'zustand';
import { recheckPlugin, usePluginHealth } from '@/stores/pluginHealth';
import { feishuBridge } from '@/bridge/feishu';
import { pluginsBridge, type ResourceProgress } from '@/bridge/plugins';
import { Badge, Button, Card, StateBanner } from '@/components/ui/primitives';

export const runtimeComponents: Record<string, string> = {
  graphify: '独立的 Python、Graphify 和 Leiden 组件',
  codegraph: 'CodeGraph CLI 和配套的 Node 运行时',
  context7: 'Context7 MCP',
  dbhub: 'DBHub 只读数据库工具',
  'web-electron-verify': 'Playwright CLI 和 Chrome DevTools MCP',
};

const runtimeChecks: Record<string, string[]> = {
  graphify: ['python', 'graphify'], codegraph: ['codegraph'],
  context7: ['mcp'], dbhub: ['dbhub'], 'web-electron-verify': ['backend'],
};

export function needsManagedRuntime(id: string, checks: readonly PluginDoctorCheck[]) {
  return checks.some(check => check.status === 'fail' && runtimeChecks[id]?.includes(check.key));
}

type Job = { progress?: string; error?: string; revision: number };
const empty: Job = { revision: 0 };
// Installation is shared across workspaces. Keep its state when the user leaves the page.
export const useRuntimeJobs = create<Record<string, Job>>(() => ({}));

function progressText(event: ResourceProgress) {
  if (event.stage === 'download') {
    const part = event.parts && event.parts > 1 ? `（${event.part}/${event.parts}）` : '';
    return `正在下载运行组件${part} · ${event.percent}%`;
  }
  return {
    verify: '正在校验下载文件…', extract: '正在解压运行组件…',
    dependencies: '正在下载并安装依赖…', probe: '正在验证运行环境…',
  }[event.stage];
}

const message = (error: unknown) => error instanceof Error ? error.message : String(error);

export async function installRuntime(id: string, onInstalled?: () => Promise<void>, root?: string) {
  const job = useRuntimeJobs.getState()[id] ?? empty;
  if (job.progress) return;
  const update = (progress: string) => useRuntimeJobs.setState({ [id]: { revision: job.revision, progress } });
  update('正在准备安装…');
  try {
    if (id === 'quiteer-pilot' && root !== undefined) {
      update('正在安装 qpilot…');
      await pluginsBridge.pluginData(root, id, { action: 'upgrade' });
    } else if (id === 'quiteer-plugin-feishu-tables') {
      update('正在安装飞书 CLI…');
      await feishuBridge.manageCli('install');
    } else {
      await pluginsBridge.resources('install', id, event => update(progressText(event)));
    }
    update('正在重新检查依赖…');
    if (onInstalled) await onInstalled();
    // The installer outlives its page. Recheck the current workspace even if
    // the user has already returned to the market or selected another project.
    const current = usePluginHealth.getState();
    if (current.byId[id] && (!onInstalled || pluginDirectory(current.roots, id) !== root)) {
      await recheckPlugin(pluginDirectory(current.roots, id), id);
    }
    useRuntimeJobs.setState({ [id]: { revision: job.revision + 1 } });
  } catch (error) {
    useRuntimeJobs.setState({ [id]: { revision: job.revision, error: message(error) } });
  }
}

export function PluginRuntimeSetup({ id, checking, onInstalled }: { id: string; checking: boolean; onInstalled?: () => Promise<void> }) {
  const job = useRuntimeJobs(state => state[id] ?? empty);
  const [unavailable, setUnavailable] = useState('');
  const [cancelError, setCancelError] = useState('');
  useEffect(() => {
    let live = true;
    void pluginsBridge.resources('status').then(items => {
      const item = items.find(p => p.id === id);
      if (live && !item?.available) setUnavailable(item ? `暂不支持此平台（${item.target}）。` : '请更新 Loom 后重试。');
    }).catch(() => { /* The install command reports the concrete failure and permits retry. */ });
    return () => { live = false; };
  }, [id]);

  return (
    <Card className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <h2 className="text-sm font-semibold">运行环境</h2>
          <Badge tone="warning">{job.progress ? '安装中' : '尚未就绪'}</Badge>
        </div>
        {job.progress ? (
          <Button variant="outline" size="sm" onClick={() => void pluginsBridge.resources('cancel', id)
            .catch(error => setCancelError(message(error)))}>取消安装</Button>
        ) : !unavailable && (
          <Button size="sm" disabled={checking} onClick={() => { setCancelError(''); void installRuntime(id, onInstalled, pluginDirectory(usePluginHealth.getState().roots, id)); }}>
            <Download className="h-3.5 w-3.5" />
            {job.error ? '重试安装' : job.revision ? '重新检查并修复' : '一键安装运行环境'}
          </Button>
        )}
      </div>
      <p className="text-xs leading-relaxed text-[var(--fg-muted)]">
        将联网安装 {runtimeComponents[id]}。
        本机插件共享组件，不修改项目或系统环境。安装后自动重新自检。
      </p>
      {job.progress && <StateBanner kind="loading" message={job.progress} />}
      {(unavailable || job.error || cancelError) && <StateBanner kind="error" message={unavailable || job.error || cancelError} />}
    </Card>
  );
}
