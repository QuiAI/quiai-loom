import { pluginDirectory } from '@/lib/pluginDirectories';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import type { PluginDoctorResult } from '@quiai/loom-protocol';
import { needsManagedRuntime, PluginRuntimeSetup } from '@/components/PluginRuntimeSetup';
import { Sparkles } from 'lucide-react';
import { toast } from 'sonner';
import { pluginsBridge } from '@/bridge/plugins';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { readDoctor, recordDoctor } from '@/stores/pluginHealth';
import { useAppStore } from '@/stores/useAppStore';

const ROLE_PRESETS = [
  { id: 'general-product', label: '通用办公 / 产品', desc: '聚焦飞书多维表格、飞书任务与蓝湖原型同步', plugins: ['quiteer-plugin-feishu-tables', 'lanhu-design'] },
  { id: 'qa-verify', label: '测试验收', desc: '飞书、蓝湖、Web/Electron 验收与端口雷达', plugins: ['quiteer-plugin-feishu-tables', 'lanhu-design', 'web-electron-verify', 'port-radar'] },
  { id: 'frontend', label: '前端开发', desc: '端口雷达、Git 安全、AI 接入、Context7、蓝湖、Sentry（全局）', plugins: ['port-radar', 'git-safety', 'ai-harness', 'context7', 'lanhu-design', 'sentry-observability'] },
  { id: 'backend-fullstack', label: '后端 / 全栈', desc: 'DBHub、端口雷达、Git 安全、AI 接入、Context7、Sentry（全局）。图谱引擎可在「代码图谱」中选择。', plugins: ['dbhub', 'port-radar', 'git-safety', 'ai-harness', 'context7', 'sentry-observability'] },
  { id: 'client-cross', label: '跨端客户端', desc: 'Flutter/Dart + Web/Electron + 端口雷达 + Git 安全 + AI 接入', plugins: ['flutter-dart', 'web-electron-verify', 'port-radar', 'git-safety', 'ai-harness'] },
];

interface Outcome {
  id: string;
  name: string;
  report?: PluginDoctorResult;
  warning?: string;
}

function needsAttention({ warning, report }: Outcome) {
  return !!warning || !report || report.circuitOpen || report.checks.some(c => c.status === 'fail');
}

export function OnboardingModal({ onClose }: { onClose: () => void }) {
  const { directories, plugins, refreshPlugins } = useAppStore();
  const [selected, setSelected] = useState('frontend');
  const [checking, setChecking] = useState('');
  const [results, setResults] = useState<Outcome[]>([]);
  const preset = ROLE_PRESETS.find((r) => r.id === selected) ?? ROLE_PRESETS[0];
  const issues = results.filter(needsAttention);
  const scope = (id: string) => pluginDirectory(directories, id);

  async function recheck(id: string) {
    try {
      const report = await readDoctor(scope(id), id);
      recordDoctor(scope(id), id, report);
      setResults(rows => rows.map(row => row.id === id ? { ...row, report } : row));
    } catch (error) {
      setResults(rows => rows.map(row => row.id === id
        ? { ...row, report: undefined, warning: '安装后复查失败，' + String(error) } : row));
    }
    if (useAppStore.getState().directories === directories) await refreshPlugins();
  }

  const handleApply = async () => {
    if (plugins.status !== 'ready' || checking) return;
    const rows: Outcome[] = [];
    for (const id of preset.plugins) {
      if (useAppStore.getState().directories !== directories) return;
      const plugin = plugins.data.find(p => p.id === id);
      const name = plugin?.name ?? id;
      setChecking(name);
      try {
        if (!plugin) throw new Error('插件未注册');
        if (plugin.scope === 'project' && !scope(id)) throw new Error('请在插件详情页配置目录');
        const { report, warning } = await pluginsBridge.setEnabled(scope(id), id, true);
        const checked = report ?? await readDoctor(scope(id), id);
        recordDoctor(scope(id), id, checked);
        rows.push({ id, name, warning, report: checked });
      } catch (err) {
        rows.push({ id, name, warning: err instanceof Error ? err.message : String(err) });
      }
      setResults([...rows]);
    }
    await refreshPlugins();
    setChecking('');
    if (!rows.some(needsAttention)) {
      toast.success(`已按「${preset.label}」启用 ${rows.length} 个插件，依赖检查完成`);
      onClose();
    }
  };

  return (
    <Dialog open onOpenChange={next => !next && !checking && onClose()}>
      <DialogContent className="max-w-lg" hideClose={!!checking}>
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Sparkles className="h-4 w-4" />
            按角色一键装配插件
          </DialogTitle>
        </DialogHeader>
        {checking || results.length ? (
          <div className="max-h-[65vh] space-y-3 overflow-auto" aria-live="polite">
            <p className="text-xs text-[var(--fg-muted)]">
              {checking ? `正在启用并检查「${checking}」…` : `共 ${results.length} 项，${issues.length} 项需要处理`}
            </p>
            {issues.map(({ id, name, report, warning }) => (
              <div key={id} className="space-y-2 rounded-lg border border-[var(--border)] p-3 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <strong>{name}</strong>
                  {!checking && <Link className="underline" to={'/tools/' + id} onClick={onClose}>查看详情与配置</Link>}
                </div>
                {warning && <p className="text-[var(--danger-fg)]">{warning}</p>}
                {report?.circuitOpen && <p>已熔断，请在详情页解除熔断。</p>}
                {report?.checks.filter(c => c.status === 'fail').map(c => (
                  <p key={c.key} className="text-[var(--fg-muted)]">{c.detail || c.label || c.key}</p>
                ))}
                {report && needsManagedRuntime(id, report.checks) && (
                  <PluginRuntimeSetup id={id} checking={!!checking} onInstalled={() => recheck(id)} />
                )}
              </div>
            ))}
          </div>
        ) : <div className="space-y-2">
          {ROLE_PRESETS.map((r) => (
            <button
              key={r.id}
              type="button"
              onClick={() => setSelected(r.id)}
              className={`w-full rounded-md border p-3 text-left text-xs transition ${
                selected === r.id ? 'border-[var(--fg)] bg-[var(--surface)]' : 'border-[var(--border)] hover:border-[var(--fg-muted)]'
              }`}
            >
              <div className="flex items-center justify-between">
                <span className="font-semibold">{r.label}</span>
                <Badge tone="neutral">{r.plugins.length} 插件</Badge>
              </div>
              <p className="mt-1 text-[var(--fg-muted)]">{r.desc}</p>
            </button>
          ))}
        </div>}
        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={!!checking}>{results.length ? '完成' : '取消'}</Button>
          {!results.length && <Button variant="primary" onClick={() => void handleApply()}
            disabled={!!checking || plugins.status !== 'ready'}>
            {checking ? '检查中…' : '一键启用所选方案'}
          </Button>}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
