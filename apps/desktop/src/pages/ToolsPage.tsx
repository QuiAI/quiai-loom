import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { RefreshCw, Search, Sparkles } from 'lucide-react';
import { OnboardingModal } from '@/components/OnboardingModal';
import { PluginIcon } from '@/components/PluginIcon';
import { Badge, Button, Card, StateBanner } from '@/components/ui/primitives';
import { useAppStore } from '@/stores/useAppStore';

export function ToolsPage() {
  const { plugins, projectRoot, refreshAll } = useAppStore();
  const [query, setQuery] = useState('');
  const [onlyEnabled, setOnlyEnabled] = useState(false);
  const [wizardOpen, setWizardOpen] = useState(false);

  const pluginList = plugins.status === 'ready' ? plugins.data : [];
  const enabledCount = pluginList.filter((p) => p.enabled).length;

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return pluginList.filter((p) => {
      if (onlyEnabled && !p.enabled) return false;
      if (!q) return true;
      return `${p.name} ${p.id} ${p.category ?? ''} ${p.description ?? ''}`.toLowerCase().includes(q);
    });
  }, [onlyEnabled, pluginList, query]);

  return (
    <div className="mx-auto flex max-w-5xl flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="text-lg font-semibold tracking-tight">工具与插件市场</h1>
          <p className="text-xs text-[var(--fg-muted)]">
            {plugins.status === 'ready'
              ? `${pluginList.length} 个内置插件 · ${enabledCount} 个已启用`
              : '插件市场与外部工具'}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-[var(--fg-muted)]" />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="搜索插件名称或 ID…"
              className="h-8 w-44 rounded-md border border-[var(--border)] bg-transparent pl-8 pr-2 text-xs"
            />
          </div>
          <Button
            variant={onlyEnabled ? 'primary' : 'outline'}
            size="sm"
            onClick={() => setOnlyEnabled((v) => !v)}
          >
            {onlyEnabled ? '仅看已启用' : '全部插件'}
          </Button>
          <Button variant="outline" size="sm" onClick={() => setWizardOpen(true)}>
            <Sparkles className="h-3.5 w-3.5" />
            角色向导
          </Button>
          <Button variant="outline" size="sm" onClick={() => void refreshAll()}>
            <RefreshCw className="h-3.5 w-3.5" />
            刷新
          </Button>
        </div>
      </div>

      {!projectRoot && <StateBanner kind="empty" message="请先在左侧选择工作区" />}

      <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
        <Link to="/tools/quiteer-pilot" aria-label="Quiteer Pilot (qpilot)">
          <Card className="flex h-full items-start gap-3 transition hover:border-[var(--fg-muted)]">
            <PluginIcon pluginId="quiteer-pilot" />
            <div className="min-w-0 flex-1">
              <div className="flex items-center justify-between gap-2">
                <span className="truncate text-sm font-medium">Quiteer Pilot (qpilot)</span>
                <Badge tone="ok">external · #260</Badge>
              </div>
              <p className="mt-1 text-xs text-[var(--fg-muted)]">
                单二进制原生 CDP 验收引擎：支持 repl 长连接、同源 iframe / Shadow DOM 与 qpilot.event.v1 卫星事件流
              </p>
            </div>
          </Card>
        </Link>

        {filtered.map((p) => (
          <Link key={p.id} to={`/tools/${encodeURIComponent(p.id)}`}>
            <Card className="flex h-full items-start gap-3 transition hover:border-[var(--fg-muted)]">
              <PluginIcon pluginId={p.id} />
              <div className="min-w-0 flex-1">
                <div className="flex items-center justify-between gap-2">
                  <span className="truncate text-sm font-medium">{p.name}</span>
                  <div className="flex shrink-0 items-center gap-1.5">
                    {p.category && <Badge>{p.category}</Badge>}
                    <Badge tone={p.enabled ? 'ok' : 'neutral'}>{p.enabled ? '已启用' : '已停用'}</Badge>
                  </div>
                </div>
                <p className="mt-1 line-clamp-2 text-xs text-[var(--fg-muted)]">{p.description ?? p.id}</p>
              </div>
            </Card>
          </Link>
        ))}
      </div>

      {plugins.status === 'loading' && <StateBanner kind="loading" message="读取插件市场..." />}
      {plugins.status === 'empty' && <StateBanner kind="empty" message={plugins.message ?? '暂无可用插件'} />}
      {plugins.status === 'error' && <StateBanner kind="error" message={`插件读取失败：${plugins.error}`} />}
      <OnboardingModal open={wizardOpen} onClose={() => setWizardOpen(false)} />
    </div>
  );
}