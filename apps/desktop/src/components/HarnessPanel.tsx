import { useEffect, useRef, useState } from 'react';
import { RefreshCw, ShieldCheck, Sparkles } from 'lucide-react';
import { toast } from 'sonner';
import { harnessBridge, type DetectedAgent } from '@/bridge/harness';
import type { AsyncState } from '@/bridge/types';
import { Badge, Button, Card, StateBanner } from '@/components/ui/primitives';
import { usePluginDirectory, useAppStore } from '@/stores/useAppStore';

export function HarnessPanel() {
  const projectRoot = usePluginDirectory('ai-harness');
  const [agents, setAgents] = useState<AsyncState<DetectedAgent[]>>({ status: 'idle' });
  const [rules, setRules] = useState<AsyncState<string>>({ status: 'idle' });
  const [preflight, setPreflight] = useState<AsyncState<unknown>>({ status: 'idle' });
  const [updateInfo, setUpdateInfo] = useState<AsyncState<Record<string, unknown>>>({ status: 'idle' });

  const generation = useRef(0);
  const syncing = useRef(false);
  const [syncBusy, setSyncBusy] = useState(false);
  const load = async () => {
    const current = ++generation.current;
    setAgents({ status: 'loading' });
    setRules({ status: 'loading' });
    const [a, r] = await Promise.all([
      harnessBridge.detectAgents(),
      harnessBridge.readRules(projectRoot),
    ]);
    if (current === generation.current) {
      setAgents(a);
      setRules(r);
    }
  };

  useEffect(() => {
    void load();
    return () => { generation.current++; };
  }, [projectRoot]);

  const handleSync = async () => {
    if (!projectRoot || syncing.current) return;
    if (!window.confirm(`同步 ${projectRoot} 的 AI Harness 接入？这会更新 Loom 托管的客户端配置。`)) return;
    if (useAppStore.getState().directories['ai-harness'] !== projectRoot) return;
    syncing.current = true;
    setSyncBusy(true);
    try {
      await harnessBridge.syncHarness(projectRoot);
      toast.success('已同步 AI Harness 接入配置');
      if (useAppStore.getState().directories['ai-harness'] === projectRoot) await load();
    } catch (err) {
      toast.error(`同步失败：${err instanceof Error ? err.message : String(err)}`);
    } finally {
      syncing.current = false;
      setSyncBusy(false);
    }
  };

  const handlePreflight = async () => {
    setPreflight({ status: 'loading' });
    setPreflight(await harnessBridge.runPreflight(projectRoot));
  };

  const handleCheckUpdate = async () => {
    setUpdateInfo({ status: 'loading' });
    setUpdateInfo(await harnessBridge.checkDesktopUpdate());
  };

  return (
    <div className="flex flex-col gap-4">
      <Card className="flex flex-col gap-3">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Sparkles className="h-4 w-4" />
            <h2 className="text-sm font-medium">AI Harness 连接（Codex / Claude Code / Antigravity / Cursor）</h2>
          </div>
          <div className="flex gap-2">
            <Button variant="outline" onClick={() => void load()}>
              <RefreshCw className="h-3.5 w-3.5" />
              <span>重新检测</span>
            </Button>
            <Button disabled={!projectRoot || syncBusy} onClick={() => void handleSync()}>一键同步配置</Button>
          </div>
        </div>
        {agents.status === 'loading' && <StateBanner kind="loading" message="检测本机 AI Harness..." />}
        {agents.status === 'empty' && <StateBanner kind="empty" message={agents.message ?? '未检测到 AI Harness'} />}
        {agents.status === 'error' && <StateBanner kind="error" message={`检测失败：${agents.error}`} />}
        {agents.status === 'ready' && (
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            {agents.data.map((a) => (
              <div
                key={a.id}
                className="flex items-center justify-between rounded-md border border-[var(--border)] px-3 py-2 text-xs"
              >
                <span className="font-medium">{a.name}</span>
                <Badge tone={a.installed ? 'ok' : 'neutral'}>
                  {a.installed ? (a.configured ? '已接入' : '已安装') : '未安装'}
                </Badge>
              </div>
            ))}
          </div>
        )}
      </Card>

      <Card className="flex flex-col gap-3">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <ShieldCheck className="h-4 w-4" />
            <h2 className="text-sm font-medium">环境预检与桌面端更新</h2>
          </div>
          <div className="flex gap-2">
            <Button variant="outline" disabled={!projectRoot || preflight.status === 'loading'} onClick={() => void handlePreflight()}>运行预检</Button>
            <Button variant="outline" disabled={updateInfo.status === 'loading'} onClick={() => void handleCheckUpdate()}>检查桌面更新</Button>
          </div>
        </div>
        {preflight.status === 'loading' && <StateBanner kind="loading" message="运行项目预检..." />}
        {preflight.status === 'error' && <StateBanner kind="error" message={`预检失败：${preflight.error}`} />}
        {preflight.status === 'ready' && (
          <pre className="max-h-40 overflow-auto rounded bg-[var(--bg)] p-2.5 text-[11px] text-[var(--fg-muted)]">
            {JSON.stringify(preflight.data, null, 2)}
          </pre>
        )}
        {updateInfo.status === 'loading' && <StateBanner kind="loading" message="检查更新中..." />}
        {updateInfo.status === 'error' && <StateBanner kind="error" message={`检查更新失败：${updateInfo.error}`} />}
        {updateInfo.status === 'ready' && (
          <pre className="max-h-32 overflow-auto rounded bg-[var(--bg)] p-2.5 text-[11px] text-[var(--fg-muted)]">
            {JSON.stringify(updateInfo.data, null, 2)}
          </pre>
        )}
      </Card>

      <Card className="flex flex-col gap-2">
        <h2 className="text-sm font-medium">AI 客户端全局规则</h2>
        {rules.status === 'loading' && <StateBanner kind="loading" message="读取项目规则..." />}
        {rules.status === 'empty' && <StateBanner kind="empty" message={rules.message ?? '无规则文件'} />}
        {rules.status === 'error' && <StateBanner kind="error" message={`读取规则失败：${rules.error}`} />}
        {rules.status === 'ready' && (
          <pre className="max-h-48 overflow-auto rounded bg-[var(--bg)] p-2.5 text-[11px] text-[var(--fg-muted)]">
            {rules.data}
          </pre>
        )}
      </Card>
    </div>
  );
}
