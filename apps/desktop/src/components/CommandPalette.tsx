import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Search } from 'lucide-react';
import { toast } from 'sonner';
import { monitorBridge } from '@/bridge/monitor';
import { PluginIcon } from '@/components/PluginIcon';
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog';
import { marketEntries } from '@/lib/graphEngines';
import { serviceEnabled } from '@/lib/sourceSections';
import { useAppStore } from '@/stores/useAppStore';

interface PaletteAction {
  id: string;
  group: string;
  label: string;
  hint?: string;
  pluginId?: string;
  run: () => void | Promise<void>;
}

export function CommandPalette({ open, onClose }: { open: boolean; onClose: () => void }) {
  const navigate = useNavigate();
  const { workspaces, plugins, projectRoot, selectWorkspace, refreshAll } = useAppStore();
  const pluginList = plugins.status === 'ready' ? plugins.data : [];
  const [query, setQuery] = useState('');
  const [activeIdx, setActiveIdx] = useState(0);

  useEffect(() => {
    if (open) {
      setQuery('');
      setActiveIdx(0);
    }
  }, [open]);

  const actions = useMemo<PaletteAction[]>(() => {
    const navItems: PaletteAction[] = [
      { id: 'nav-home', group: '页面', label: '工作台', hint: '/', run: () => navigate('/') },
      { id: 'nav-todos', group: '页面', label: '待办队列', hint: '/todos', run: () => navigate('/todos') },
      { id: 'nav-library', group: '页面', label: '资料 · 接口文档', hint: '/library/api-doc', run: () => navigate('/library/api-doc') },
      { id: 'nav-tools', group: '页面', label: '工具与插件市场', hint: '/tools', run: () => navigate('/tools') },
      { id: 'nav-skills', group: '页面', label: 'Skills 技能市场', hint: '/skills', run: () => navigate('/skills') },
      { id: 'nav-mastergo', group: '页面', label: '资料 · MasterGo', hint: '/library/mastergo', run: () => navigate('/library/mastergo') },
      { id: 'nav-other', group: '页面', label: '资料 · 其他', hint: '/library/other', run: () => navigate('/library/other') },
      ...(serviceEnabled('lanhu', pluginList) ? [{ id: 'nav-lanhu', group: '页面', label: '蓝湖原型', hint: '/lanhu', run: () => navigate('/lanhu') }] : []),
      ...(serviceEnabled('feishu', pluginList) ? [{ id: 'nav-feishu', group: '页面', label: '飞书多维表格与任务', hint: '/feishu', run: () => navigate('/feishu') }] : []),
      { id: 'nav-harness', group: '页面', label: 'Harness 接管与规则同步', hint: '/harness', run: () => navigate('/harness') },
      { id: 'nav-monitor', group: '页面', label: '监控 · 用量与代码诊断', hint: '/monitor', run: () => navigate('/monitor') },
      { id: 'nav-history', group: '页面', label: '操作历史与一键回滚', hint: '/history', run: () => navigate('/history') },
      { id: 'nav-devops', group: '页面', label: '运行运维 · 端口 / 快照', hint: '/devops', run: () => navigate('/devops') },
      { id: 'nav-settings', group: '页面', label: '设置 · 自检与更新', hint: '/settings', run: () => navigate('/settings') },
    ];

    const quickOps: PaletteAction[] = [
      {
        id: 'op-refresh',
        group: '快捷操作',
        label: '刷新当前工作区与插件状态',
        run: async () => {
          await refreshAll();
          toast.success('已刷新工作区数据');
        },
      },
      ...(projectRoot
        ? [
            {
              id: 'op-lint',
              group: '快捷操作',
              label: '立即触发增量 Lint 诊断',
              run: async () => {
                await monitorBridge.triggerLint(projectRoot);
                toast.success('增量 Lint 执行完成');
                navigate('/monitor');
              },
            },
          ]
        : []),
    ];

    const wsItems: PaletteAction[] = workspaces.map((w) => ({
      id: `ws-${w.id}`,
      group: '切换工作区',
      label: w.name,
      hint: w.path,
      run: () => {
        selectWorkspace(w);
        toast.success(`已切换到 ${w.name}`);
      },
    }));

    const pluginItems: PaletteAction[] = marketEntries(pluginList).filter(p => p.enabled).map((p) => ({
      id: `plugin-${p.id}`,
      pluginId: p.id,
      group: '插件',
      label: p.name,
      hint: p.engineName ?? '已启用',
      run: () => navigate(`/tools/${encodeURIComponent(p.id)}`),
    }));

    return [...navItems, ...quickOps, ...wsItems, ...pluginItems];
  }, [navigate, pluginList, projectRoot, refreshAll, selectWorkspace, workspaces]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return actions.slice(0, 18);
    return actions
      .filter((a) => `${a.group} ${a.label} ${a.hint ?? ''}`.toLowerCase().includes(q))
      .slice(0, 20);
  }, [actions, query]);

  useEffect(() => {
    setActiveIdx(0);
  }, [query]);

  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogContent hideClose className="top-[32%] max-w-lg gap-0 overflow-hidden p-0">
        <DialogTitle className="sr-only">快速跳转命令面板</DialogTitle>
        <div className="flex items-center gap-2 border-b border-[var(--border)] px-3.5 py-2.5">
          <Search className="h-4 w-4 text-[var(--fg-muted)]" />
          <input
            autoFocus
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'ArrowDown') {
                e.preventDefault();
                setActiveIdx((i) => (filtered.length ? (i + 1) % filtered.length : 0));
              } else if (e.key === 'ArrowUp') {
                e.preventDefault();
                setActiveIdx((i) => (filtered.length ? (i - 1 + filtered.length) % filtered.length : 0));
              } else if (e.key === 'Enter' && filtered[activeIdx]) {
                e.preventDefault();
                void filtered[activeIdx].run();
                onClose();
              }
            }}
            placeholder="跳转页面、插件、工作区或快捷操作… (↑↓ 选择 · Enter 确认)"
            className="flex-1 bg-transparent text-xs outline-none placeholder:text-[var(--fg-muted)]"
          />
        </div>
        <div className="max-h-80 overflow-auto p-1.5">
          {filtered.length === 0 ? (
            <div className="py-8 text-center text-xs text-[var(--fg-muted)]">没有匹配的命令</div>
          ) : (
            filtered.map((item, idx) => (
              <button
                key={item.id}
                type="button"
                onMouseEnter={() => setActiveIdx(idx)}
                onClick={() => {
                  void item.run();
                  onClose();
                }}
                className={`flex w-full items-center justify-between gap-2 rounded-md px-2.5 py-2 text-left text-xs transition ${
                  idx === activeIdx ? 'bg-[var(--surface)] text-[var(--fg)]' : 'text-[var(--fg-muted)]'
                }`}
              >
                <div className="flex min-w-0 items-center gap-2">
                  <span className="rounded border border-[var(--border)] bg-[var(--bg)] px-1.5 py-0.5 text-[10px] text-[var(--fg-muted)]">
                    {item.group}
                  </span>
                  {item.pluginId && <PluginIcon pluginId={item.pluginId} framed={false} className="h-3.5 w-3.5" />}
                  <span className="truncate font-medium text-[var(--fg)]">{item.label}</span>
                </div>
                {item.hint && (
                  <span className="max-w-[180px] truncate text-[11px] text-[var(--fg-muted)]">
                    {item.hint}
                  </span>
                )}
              </button>
            ))
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
