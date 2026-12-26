import { pluginDirectory } from '@/lib/pluginDirectories';
import type { PluginDoctorCheck } from '@quiai/loom-protocol';
import { Download, Loader2, RotateCcw } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { pluginsBridge } from '@/bridge/plugins';
import { runtimeComponents, installRuntime, needsManagedRuntime, useRuntimeJobs } from '@/components/PluginRuntimeSetup';
import { PluginIcon } from '@/components/PluginIcon';
import { Button, Card } from '@/components/ui/primitives';
import { recheckPlugin, usePluginHealth, type Health } from '@/stores/pluginHealth';

type Entry = { id: string; name: string; enabled: boolean; circuitOpen?: boolean; engineName?: string };
type Resource = Awaited<ReturnType<typeof pluginsBridge.resources>>[number];

function installation(id: string, failed: readonly PluginDoctorCheck[]) {
  if (needsManagedRuntime(id, failed)) return runtimeComponents[id];
  if (id === 'quiteer-pilot' && failed.some(c => c.key === 'qpilot-binary')) return 'qpilot';
  if (id === 'quiteer-plugin-feishu-tables' && failed.some(c => c.key === 'lark-cli')) return '飞书 CLI';
}

export function MarketDependencies({ entries }: { entries: Entry[] }) {
  const health = usePluginHealth();
  const jobs = useRuntimeJobs();
  const [resources, setResources] = useState<Resource[]>();
  const enabled = entries.filter(p => p.enabled);
  const pending = enabled.filter(p => health.byId[p.id]?.pending).length;
  const issues = enabled.flatMap(p => {
    const state: Health = health.byId[p.id] ?? {};
    const failed = state.report?.checks.filter(c => c.status === 'fail') ?? [];
    const tripped = state.report?.circuitOpen ?? p.circuitOpen;
    const job = jobs[p.id];
    if (!tripped && !failed.length && !state.error && !job?.progress) return [];
    return [{ ...p, state, failed, tripped, job, tool: installation(p.id, failed) }];
  });
  const needsCatalog = issues.some(p => p.tool && runtimeComponents[p.id]);
  useEffect(() => {
    if (!needsCatalog) return;
    let live = true;
    void pluginsBridge.resources('status').then(items => {
      if (live) setResources(items);
    }).catch(() => { /* A manual installation will surface a retryable error. */ });
    return () => { live = false; };
  }, [needsCatalog]);
  const navigate = useNavigate();
  if (!issues.length && !pending) return null;
  return (
    <Card role="region" aria-label="插件依赖" className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-sm font-medium">插件依赖{issues.length > 0 && ` · ${issues.length} 项待处理`}</h2>
        {pending > 0 && <span role="status" className="flex items-center gap-1 text-xs text-[var(--fg-muted)]">
          <Loader2 className="h-3.5 w-3.5 animate-spin" />正在检查 {pending} 个插件
        </span>}
      </div>
      <div className="divide-y divide-[var(--border)]">
        {issues.map(({ id, name, engineName, state, failed, tripped, job, tool }) => {
          const root = pluginDirectory(health.roots, id);
          const title = engineName ?? name;
          const managed = !!runtimeComponents[id];
          const unsupported = tool && managed && resources && !resources.some(r => r.id === id && r.available);
          const install = !!tool && !tripped && !unsupported;
          const config = failed.filter(c => c.missingRequired === 'configuration').map(c => c.label).join('、');
          const details = failed.filter(c => c.key !== 'dartMcp' || failed.length === 1)
            .map(c => c.label || c.key).join('、');
          const hint = tripped ? '插件已熔断，请先恢复' : state.error ? '依赖检查失败，' + state.error
            : unsupported ? '当前平台没有可用的安装包' : install ? '待安装 · ' + tool + (config ? ' · 待配置 ' + config : '')
            : config ? '待配置 ' + config
            : id === 'flutter-dart' ? '请安装或配置 ' + details : failed[0]?.detail || details;
          return (
            <div key={id} className="flex flex-wrap items-center gap-3 py-2.5 last:pb-0">
              <PluginIcon pluginId={id} className="h-8 w-8" />
              <div className="min-w-0 flex-1 text-xs">
                <p className="font-medium">{title}</p>
                <p className="mt-1 break-words text-[var(--fg-muted)]">{job?.progress || hint}</p>
                {install && job?.error && <p role="alert" className="mt-1 text-[var(--danger-fg)]">{job.error}</p>}
              </div>
              {job?.progress ? <Loader2 aria-label="安装中" className="h-4 w-4 animate-spin" />
                : install ? (
                  <Button size="sm" aria-label={`${job?.error ? '重试安装' : '一键安装'} ${title}`}
                    onClick={() => void installRuntime(id, undefined, root)}>
                    <Download className="h-3.5 w-3.5" />{job?.error ? '重试安装' : '一键安装'}
                  </Button>
                ) : state.error && !tripped ? (
                  <Button size="sm" variant="outline" onClick={() => void recheckPlugin(root, id)}>
                    <RotateCcw className="h-3.5 w-3.5" />重新检查
                  </Button>
                ) : (
                  <Button size="sm" variant="outline" onClick={() => navigate('/tools/' + encodeURIComponent(id))}>
                    {tripped ? '查看并恢复' : unsupported ? '查看详情' : '查看与配置'}
                  </Button>
                )}
            </div>
          );
        })}
      </div>
    </Card>
  );
}
