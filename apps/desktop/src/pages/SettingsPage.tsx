import { useSearchParams } from 'react-router-dom';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { WorkspaceEditor } from '@/components/WorkspaceEditor';
import { HarnessPage } from '@/pages/HarnessPage';
import { useCallback, useEffect, useState } from 'react';
import { CheckCircle2, Database, RefreshCw, ShieldCheck, XCircle } from 'lucide-react';
import { toast } from 'sonner';
import { monitorBridge, type DbStats, type StartupSelfCheckResult } from '@/bridge/monitor';
import { DesktopUpdaterCard } from '@/components/DesktopUpdaterCard';
import { Badge, Button, Card } from '@/components/ui/primitives';
import { useAppStore } from '@/stores/useAppStore';

export function SettingsPage() {
  const [params, setParams] = useSearchParams();
  const raw = params.get('tab');
  const tab = raw === 'workspaces' || raw === 'harness' ? raw : 'general';
  return (
    <Tabs value={tab} onValueChange={value => setParams(value === 'general' ? {} : { tab: value }, { replace: true })}
      className="mx-auto max-w-6xl space-y-4">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-lg font-semibold tracking-tight">设置</h1>
        <TabsList>
          <TabsTrigger value="general">通用</TabsTrigger>
          <TabsTrigger value="workspaces">工作区</TabsTrigger>
          <TabsTrigger value="harness">AI 接入</TabsTrigger>
        </TabsList>
      </header>
      <TabsContent value="general"><GeneralSettings /></TabsContent>
      <TabsContent value="workspaces" className="space-y-4">
        <p className="text-xs text-[var(--fg-muted)]">每个工作区可收藏多个目录。在插件和工具中点击「选择工作区」即可选用。</p>
        <WorkspaceEditor />
      </TabsContent>
      <TabsContent value="harness">
        <HarnessPage />
      </TabsContent>
    </Tabs>
  );
}

function GeneralSettings() {
  const { theme, toggleTheme } = useAppStore();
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
          <h2 className="text-base font-semibold">自检、存储与软件更新</h2>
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

      {stats && (
        <Card className="space-y-2 p-4">
          <div className="flex items-center gap-2 text-sm font-semibold">
            <Database className="h-4 w-4 text-[var(--fg-muted)]" />
            本地 SQLite 存储统计
          </div>
          <div className="truncate font-mono text-[11px] text-[var(--fg-muted)]">{stats.path}</div>
          <div className="flex flex-wrap gap-2 text-xs">
            <Badge tone="neutral">大小 {(stats.sizeBytes / 1024).toFixed(1)} KB</Badge>
            <Badge tone="neutral">待办 {stats.todosCount}</Badge>
            <Badge tone="neutral">遥测 {stats.telemetryCount}</Badge>
            <Badge tone="neutral">日志 {stats.runtimeLogsCount}</Badge>
          </div>
        </Card>
      )}
    </div>
  );
}
