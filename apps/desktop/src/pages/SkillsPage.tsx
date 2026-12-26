import { useCallback, useEffect, useMemo, useState } from 'react';
import { Download, ExternalLink, RefreshCw, Search, ShieldCheck, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import {
  skillAccessLabel,
  skillOriginLabel,
  skillsBridge,
  type CatalogItem,
  type InstalledSkill,
  type SkillScope,
} from '@/bridge/skills';
import { Badge, Button, Card, StateBanner } from '@/components/ui/primitives';
import { usePluginDirectory } from '@/stores/useAppStore';

export function SkillsPage() {
  const projectRoot = usePluginDirectory('ai-harness');
  const [scope, setScope] = useState<SkillScope>('global');
  const [tab, setTab] = useState<'installed' | 'catalog'>('installed');
  const [query, setQuery] = useState('');
  const [clientFilter, setClientFilter] = useState('all');

  const [installed, setInstalled] = useState<InstalledSkill[]>([]);
  const [catalog, setCatalog] = useState<CatalogItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [busyKey, setBusyKey] = useState<string | null>(null);

  const loadAll = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const [skillsList, catalogList] = await Promise.all([
        skillsBridge.readSkills(projectRoot || ''),
        skillsBridge.readCatalog(projectRoot || '', scope),
      ]);
      setInstalled(skillsList);
      setCatalog(catalogList);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, [projectRoot, scope]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const clients = useMemo(() => {
    const set = new Set<string>();
    for (const s of installed) {
      if (s.scope === scope && s.client) set.add(s.client);
    }
    return Array.from(set).sort();
  }, [installed, scope]);

  const filteredInstalled = useMemo(() => {
    const q = query.trim().toLowerCase();
    return installed.filter((item) => {
      if (item.scope !== scope) return false;
      if (clientFilter !== 'all' && item.client !== clientFilter) return false;
      if (!q) return true;
      return [item.name, item.client, item.source, item.path, skillOriginLabel(item)].some((f) =>
        f.toLowerCase().includes(q),
      );
    });
  }, [installed, scope, clientFilter, query]);

  const totalAlwaysOn = useMemo(
    () => filteredInstalled.reduce((acc, s) => acc + (s.enabled === false ? 0 : s.alwaysOnTokens), 0),
    [filteredInstalled],
  );

  const handleInstall = async (item: CatalogItem) => {
    setBusyKey(`install:${item.skill.id}`);
    try {
      const res = await skillsBridge.install(projectRoot || '', item.skill, scope);
      toast.success(`已安装 ${item.skill.name}（写入 ${res.paths?.length ?? 1} 处）`);
      await loadAll();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyKey(null);
    }
  };

  const handleToggle = async (item: InstalledSkill) => {
    setBusyKey(`toggle:${item.id}`);
    try {
      const next = item.enabled === false;
      await skillsBridge.setEnabled(projectRoot || '', item, next);
      toast.success(`${item.name} 已${next ? '启用' : '停用'}`);
      await loadAll();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyKey(null);
    }
  };

  const handleRemove = async (item: InstalledSkill) => {
    setBusyKey(`remove:${item.id}`);
    try {
      await skillsBridge.remove(projectRoot || '', item);
      toast.success(`已移除 ${item.name}`);
      await loadAll();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyKey(null);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="text-lg font-semibold tracking-tight">Skills 技能市场与管理</h1>
          <p className="text-xs text-[var(--fg-muted)]">
            真实扫描本机客户端技能目录与官方精选白名单，实时核算常驻 Token 开销
          </p>
        </div>
        <div className="flex items-center gap-2">
          <div className="inline-flex rounded-md border border-[var(--border)] p-0.5 text-xs">
            <button
              type="button"
              className={`rounded px-2.5 py-1 ${scope === 'global' ? 'bg-[var(--accent)] text-[var(--accent-fg)]' : ''}`}
              onClick={() => setScope('global')}
            >
              全局目录
            </button>
            <button
              type="button"
              className={`rounded px-2.5 py-1 ${scope === 'project' ? 'bg-[var(--accent)] text-[var(--accent-fg)]' : ''}`}
              onClick={() => setScope('project')}
              disabled={!projectRoot}
            >
              当前项目
            </button>
          </div>
          <Button variant="outline" size="sm" onClick={() => void loadAll()} disabled={loading}>
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            刷新
          </Button>
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border)] pb-2">
        <div className="flex items-center gap-2">
          <Button variant={tab === 'installed' ? 'primary' : 'outline'} size="sm" onClick={() => setTab('installed')}>
            已安装 ({filteredInstalled.length})
          </Button>
          <Button variant={tab === 'catalog' ? 'primary' : 'outline'} size="sm" onClick={() => setTab('catalog')}>
            官方精选市场 ({catalog.length})
          </Button>
        </div>
        {tab === 'installed' && (
          <div className="flex flex-wrap items-center gap-2">
            <Badge tone="neutral">常驻开销约 {totalAlwaysOn.toLocaleString()} tokens</Badge>
            <select
              value={clientFilter}
              onChange={(e) => setClientFilter(e.target.value)}
              className="h-8 rounded-md border border-[var(--border)] bg-transparent px-2 text-xs"
            >
              <option value="all">全部客户端</option>
              {clients.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
            <div className="relative">
              <Search className="pointer-events-none absolute left-2 top-2 h-3.5 w-3.5 text-[var(--fg-muted)]" />
              <input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="搜索技能名 / 路径"
                className="h-8 w-44 rounded-md border border-[var(--border)] bg-transparent pl-7 pr-2 text-xs"
              />
            </div>
          </div>
        )}
      </div>

      {error && <StateBanner kind="error" title="读取技能清单失败" description={error} />}

      {tab === 'installed' ? (
        filteredInstalled.length === 0 ? (
          <StateBanner
            kind="empty"
            title={loading ? '正在扫描本机技能…' : '当前范围暂无已安装技能'}
            description="可切换到「官方精选市场」一键安装官方白名单技能。"
          />
        ) : (
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            {filteredInstalled.map((item) => {
              const isReadOnly = item.origin === 'repository' || (!item.manageable && !item.removable);
              return (
                <Card key={item.id} className="space-y-2 p-4">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="truncate text-sm font-medium">{item.name}</div>
                      <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[11px] text-[var(--fg-muted)]">
                        <Badge tone="neutral">{item.client}</Badge>
                        <span>{skillOriginLabel(item)}</span>
                        <span>·</span>
                        <span>{skillAccessLabel(item)}</span>
                      </div>
                    </div>
                    <Badge tone={item.enabled === false ? 'warning' : 'success'}>
                      {item.enabled === false ? '已停用' : '已启用'}
                    </Badge>
                  </div>
                  <div className="truncate rounded bg-[var(--surface)] px-2 py-1 font-mono text-[11px] text-[var(--fg-muted)]">
                    {item.path}
                  </div>
                  <div className="flex items-center justify-between pt-1 text-xs">
                    <span className="text-[var(--fg-muted)]">
                      常驻 {item.alwaysOnTokens} tok · 触发 {item.triggerTokens} tok
                    </span>
                    <div className="flex items-center gap-1.5">
                      {item.manageable && item.origin !== 'repository' && (
                        <Button
                          variant="outline"
                          size="sm"
                          disabled={busyKey !== null}
                          onClick={() => void handleToggle(item)}
                        >
                          {item.enabled === false ? '启用' : '停用'}
                        </Button>
                      )}
                      {!isReadOnly && (
                        <Button
                          variant="outline"
                          size="sm"
                          disabled={busyKey !== null}
                          onClick={() => void handleRemove(item)}
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                          移除
                        </Button>
                      )}
                    </div>
                  </div>
                </Card>
              );
            })}
          </div>
        )
      ) : (
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
          {catalog.map((entry) => (
            <Card key={entry.skill.id} className="flex flex-col justify-between space-y-3 p-4">
              <div className="space-y-1.5">
                <div className="flex items-start justify-between gap-2">
                  <div className="text-sm font-medium">{entry.skill.name}</div>
                  <Badge tone={entry.installed.length > 0 ? 'success' : 'neutral'}>{entry.status}</Badge>
                </div>
                <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-[var(--fg-muted)]">
                  <span className="inline-flex items-center gap-1">
                    <ShieldCheck className="h-3 w-3" />
                    {entry.skill.trustBadge}
                  </span>
                  <span>·</span>
                  <span>作者 {entry.skill.author}</span>
                  <span>·</span>
                  <span>Token 占用：{entry.skill.tokenFootprint}</span>
                </div>
                <p className="text-xs leading-relaxed text-[var(--fg-muted)]">{entry.skill.description}</p>
                {entry.missing.length > 0 && (
                  <p className="text-[11px] text-[var(--fg-muted)]">
                    待安装目标：{entry.missing.join('、')}
                  </p>
                )}
              </div>
              <div className="flex items-center justify-between pt-1">
                <a
                  href={entry.skill.repoUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 text-xs text-[var(--fg-muted)] hover:underline"
                >
                  仓库说明 <ExternalLink className="h-3 w-3" />
                </a>
                {entry.canInstall ? (
                  <Button
                    variant="primary"
                    size="sm"
                    disabled={busyKey !== null}
                    onClick={() => void handleInstall(entry)}
                  >
                    <Download className="h-3.5 w-3.5" />
                    {busyKey === `install:${entry.skill.id}` ? '安装中…' : entry.action}
                  </Button>
                ) : (
                  <Badge tone="success">已就绪</Badge>
                )}
              </div>
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}
