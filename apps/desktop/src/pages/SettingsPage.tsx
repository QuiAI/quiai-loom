import { useCallback, useEffect, useState } from 'react';
import { CheckCircle2, Database, FolderGit2, FolderPlus, RefreshCw, ShieldCheck, SlidersHorizontal, XCircle } from 'lucide-react';
import { toast } from 'sonner';
import { monitorBridge, type DbStats, type StartupSelfCheckResult } from '@/bridge/monitor';
import { DesktopUpdaterCard } from '@/components/DesktopUpdaterCard';
import { WorkspaceManagerDialog } from '@/components/WorkspaceManagerDialog';
import { Badge, Button, Card } from '@/components/ui/primitives';
import { useAppStore } from '@/stores/useAppStore';

export function SettingsPage() {
  const { theme, toggleTheme, workspaces, workspaceName, addWorkspace } = useAppStore();
  const [wsManagerOpen, setWsManagerOpen] = useState(false);
  const [selfCheck, setSelfCheck] = useState<StartupSelfCheckResult | null>(null);
  const [stats, setStats] = useState<DbStats | null>(null);
  const [settings, setSettings] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(false);

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const [sc, st, kv] = await Promise.allSettled([
        monitorBridge.runStartupSelfCheck(),
        monitorBridge.dbGetStats(),
        monitorBridge.dbGetAllSettings(),
      ]);
      if (sc.status === 'fulfilled') setSelfCheck(sc.value);
      if (st.status === 'fulfilled') setStats(st.value);
      if (kv.status === 'fulfilled') setSettings(kv.value);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const handleToggleSetting = async (key: string, next: string) => {
    try {
      await monitorBridge.dbSetSetting(key, next);
      setSettings((prev) => ({ ...prev, [key]: next }));
      toast.success('设置已保存');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="text-lg font-semibold tracking-tight">设置 · 自检、存储与软件更新</h1>
          <p className="text-xs text-[var(--fg-muted)]">
            主题外观、启动自检项、SQLite 本地缓存统计与签名自动更新
          </p>
        </div>
        <Button variant="outline" size="sm" onClick={() => void loadAll()} disabled={loading}>
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
          重新自检
        </Button>
      </div>

      <DesktopUpdaterCard />

      <Card className="flex flex-wrap items-center justify-between gap-2 p-4">
        <div>
          <div className="text-sm font-semibold">界面主题</div>
          <div className="text-xs text-[var(--fg-muted)]">
            当前：{theme === 'dark' ? '深色 Geist 主题' : '浅色 Geist 主题'}
          </div>
        </div>
        <div className="flex items-center gap-2">
          <Button variant="outline" size="sm" onClick={toggleTheme}>
            切换为{theme === 'dark' ? '浅色' : '深色'}
          </Button>
          <Button
            variant="outline"
            size="sm"
            onClick={() => void handleToggleSetting('auto_start_daemon', settings.auto_start_daemon === 'false' ? 'true' : 'false')}
          >
            自动拉起 Daemon：{settings.auto_start_daemon === 'false' ? '关' : '开'}
          </Button>
        </div>
      </Card>

      <Card className="space-y-3 p-4">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2 text-sm font-semibold">
            <ShieldCheck className="h-4 w-4 text-[var(--fg-muted)]" />
            启动环境自检
          </div>
          {selfCheck && (
            <Badge tone={selfCheck.ok ? 'success' : 'warning'}>
              {selfCheck.ok ? '全部通过' : '存在告警'} · {selfCheck.checkedAt}
            </Badge>
          )}
        </div>
        {selfCheck && selfCheck.items.length > 0 ? (
          <div className="space-y-1.5">
            {selfCheck.items.map((item) => (
              <div
                key={item.id}
                className="flex items-center justify-between gap-2 rounded border border-[var(--border)] px-3 py-2 text-xs"
              >
                <div className="flex items-center gap-2">
                  {item.ok ? (
                    <CheckCircle2 className="h-3.5 w-3.5 text-emerald-500" />
                  ) : (
                    <XCircle className="h-3.5 w-3.5 text-rose-500" />
                  )}
                  <span className="font-medium">{item.label}</span>
                </div>
                <span className="max-w-[320px] truncate text-[var(--fg-muted)]">{item.detail}</span>
              </div>
            ))}
          </div>
        ) : (
          <p className="text-xs text-[var(--fg-muted)]">桌面端运行时可查看完整启动自检清单。</p>
        )}
      </Card>

      <Card className="flex flex-wrap items-center justify-between gap-3 p-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2 text-sm font-semibold">
            <FolderGit2 className="h-4 w-4 text-[var(--neon)]" />
            工作区与多仓注册表
            <Badge tone="neutral">{workspaces.length} 个工作区</Badge>
          </div>
          <p className="text-xs text-[var(--fg-muted)]">
            {workspaceName ? `当前工作区：${workspaceName}` : '尚未选择工作区'} · 支持增删、重命名及多仓成员目录挂载
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button
            variant="outline"
            size="sm"
            onClick={async () => {
              try {
                const added = await addWorkspace();
                if (added) toast.success(`已切换工作区：${added.name}`);
              } catch (err) {
                toast.error(err instanceof Error ? err.message : String(err));
              }
            }}
          >
            <FolderPlus className="h-3.5 w-3.5" />
            添加工作区
          </Button>
          <Button variant="primary" size="sm" onClick={() => setWsManagerOpen(true)}>
            <SlidersHorizontal className="h-3.5 w-3.5" />
            管理工作区
          </Button>
        </div>
      </Card>

      <WorkspaceManagerDialog open={wsManagerOpen} onOpenChange={setWsManagerOpen} />

      {stats && (
        <Card className="space-y-2 p-4">
          <div className="flex items-center gap-2 text-sm font-semibold">
            <Database className="h-4 w-4 text-[var(--fg-muted)]" />
            本地 SQLite 存储统计
          </div>
          <div className="truncate font-mono text-[11px] text-[var(--fg-muted)]">{stats.path}</div>
          <div className="flex flex-wrap gap-2 text-xs">
            <Badge tone="neutral">大小 {(stats.sizeBytes / 1024).toFixed(1)} KB</Badge>
            <Badge tone="neutral">工作区 {stats.workspacesCount}</Badge>
            <Badge tone="neutral">待办 {stats.todosCount}</Badge>
            <Badge tone="neutral">遥测 {stats.telemetryCount}</Badge>
            <Badge tone="neutral">日志 {stats.runtimeLogsCount}</Badge>
          </div>
        </Card>
      )}
    </div>
  );
}
