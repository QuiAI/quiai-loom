import type { PluginDoctorResult } from '@quiai/loom-protocol';
import { useState } from 'react';
import { pluginsBridge } from '@/bridge/plugins';
import { PluginIcon } from '@/components/PluginIcon';
import { Badge, Card, StateBanner } from '@/components/ui/primitives';
import { graphEngines, graphSelection, isGraphEngine } from '@/lib/graphEngines';
import { recordDoctor } from '@/stores/pluginHealth';
import { useAppStore, usePluginDirectory } from '@/stores/useAppStore';

export function GraphEnginePicker({ onChecked }: { onChecked: (report?: PluginDoctorResult) => void }) {
  const { plugins, refreshPlugins } = useAppStore();
  const projectRoot = usePluginDirectory('codegraph');
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const list = plugins.status === 'ready' ? plugins.data : [];
  const { engines, active, enabled, conflict } = graphSelection(list);
  const ready = plugins.status === 'ready' && !!projectRoot;

  async function select(id?: string) {
    if (!ready || pending) return;
    setError('');
    setPending(true);
    try {
      if (id) {
        // The runtime switches all conflicts. Never silently turn off a third-party plugin.
        const target = engines.find(engine => engine.id === id);
        const blocker = list.find(p => p.enabled && !isGraphEngine(p.id) &&
          (p.conflictsWith?.includes(id) || target?.conflictsWith?.includes(p.id)));
        if (blocker) throw new Error(`请先停用与该引擎冲突的插件「${blocker.name}」。`);
        const { report, warning } = await pluginsBridge.setEnabled(projectRoot, id, true, true);
        if (report) recordDoctor(projectRoot, id, report);
        onChecked(report);
        if (warning) setError(warning);
      } else {
        onChecked();
        for (const engine of enabled) await pluginsBridge.setEnabled(projectRoot, engine.id, false);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      // Harness sync can fail after the workspace setting has been saved.
      if (useAppStore.getState().directories.codegraph === projectRoot) await refreshPlugins();
      setPending(false);
    }
  }

  return (
    <Card className="space-y-3">
      <fieldset disabled={!ready || pending} className="space-y-3">
        <legend className="sr-only">选择代码图谱引擎</legend>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h1 className="text-lg font-semibold tracking-tight">代码图谱</h1>
          <label className="flex cursor-pointer items-center gap-2 text-xs">
            <input type="radio" name="graph-engine" className="accent-[var(--accent)]"
              checked={ready && !enabled.length} onChange={() => void select()} />
            关闭图谱
          </label>
        </div>
        <p className="text-xs text-[var(--fg-muted)]">每个项目可启用一个引擎。切换时自动停用原引擎，保留各自的本地索引。</p>
        {conflict && <StateBanner kind="error" message="旧配置同时启用了两个引擎。请选择一个引擎或关闭图谱。" />}
        <div className="grid gap-3 md:grid-cols-2">
          {graphEngines.map(engine => {
            const selected = active?.id === engine.id;
            const available = engines.some(p => p.id === engine.id);
            return (
              <label key={engine.id} className={`flex cursor-pointer flex-col gap-2 rounded-lg border p-3 text-xs leading-relaxed
                has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-[var(--accent)]
                ${selected ? 'border-[var(--ok-border)] bg-[var(--ok-bg)]' : 'border-[var(--border)] hover:border-[var(--neon-border)]'}`}>
                <span className="flex min-h-6 items-center gap-2">
                  <PluginIcon pluginId={engine.id} framed={false} />
                  <strong className="text-sm">{engine.name}</strong>
                  {selected && <Badge tone="ok">当前引擎</Badge>}
                  {ready && !available && <Badge tone="warning">未注册</Badge>}
                  <input type="radio" name="graph-engine" aria-label={engine.name} disabled={!available}
                    className="ml-auto accent-[var(--accent)]" checked={selected} onChange={() => void select(engine.id)} />
                </span>
                <span className="font-medium">{engine.useCase}</span>
                <span className="flex-1 text-[var(--fg-muted)]">{engine.description}</span>
                <span className="text-[var(--fg-muted)]">{engine.update}</span>
                <span className="border-t border-[var(--border)] pt-2 text-[var(--fg-muted)]">{engine.requires}</span>
              </label>
            );
          })}
        </div>
      </fieldset>
      {!projectRoot ? <StateBanner kind="empty" message="选择工作区后即可设置图谱引擎" />
        : plugins.status === 'error' ? <StateBanner kind="error" message={plugins.error} />
        : pending || plugins.status === 'loading' ? <StateBanner kind="loading" message={pending ? '正在切换引擎并检查依赖…' : '正在读取插件状态…'} />
        : !engines.length && <StateBanner kind="empty" message="当前工作区没有可用的图谱引擎" />}
      {error && <StateBanner kind="error" message={error} />}
    </Card>
  );
}
