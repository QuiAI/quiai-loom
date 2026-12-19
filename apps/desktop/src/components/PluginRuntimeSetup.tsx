import { useEffect, useState } from 'react';
import { Download } from 'lucide-react';
import { create } from 'zustand';
import { pluginsBridge, type ResourceProgress } from '@/bridge/plugins';
import { Badge, Button, Card, StateBanner } from '@/components/ui/primitives';

const components: Record<string, string> = {
  graphify: '独立的 Python、Graphify 和 Leiden 组件',
  codegraph: 'CodeGraph CLI 和配套的 Node 运行时',
  context7: 'Context7 MCP',
  dbhub: 'DBHub 只读数据库工具',
  'web-electron-verify': 'Playwright CLI 和 Chrome DevTools MCP',
};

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

async function install(id: string) {
  const job = useRuntimeJobs.getState()[id] ?? empty;
  if (job.progress) return;
  const update = (progress: string) => useRuntimeJobs.setState({ [id]: { revision: job.revision, progress } });
  update('正在准备安装…');
  try {
    await pluginsBridge.resources('install', id, event => update(progressText(event)));
    useRuntimeJobs.setState({ [id]: { revision: job.revision + 1 } });
  } catch (error) {
    useRuntimeJobs.setState({ [id]: { revision: job.revision, error: message(error) } });
  }
}

export function PluginRuntimeSetup({ id, checking }: { id: string; checking: boolean }) {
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
          <Button size="sm" disabled={checking} onClick={() => { setCancelError(''); void install(id); }}>
            <Download className="h-3.5 w-3.5" />
            {job.error ? '重试安装' : job.revision ? '重新检查并修复' : '一键安装运行环境'}
          </Button>
        )}
      </div>
      <p className="text-xs leading-relaxed text-[var(--fg-muted)]">
        将联网安装{components[id]}。
        同一用户的工作区共享组件，不修改项目或系统环境。安装后自动重新自检。
      </p>
      {job.progress && <StateBanner kind="loading" message={job.progress} />}
      {(unavailable || job.error || cancelError) && <StateBanner kind="error" message={unavailable || job.error || cancelError} />}
    </Card>
  );
}
