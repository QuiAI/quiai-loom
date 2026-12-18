import { useCallback, useEffect, useState } from 'react';
import { CheckCircle2, Copy, Cpu, FileCode2, Plug, RefreshCw, Save, ShieldAlert, Terminal } from 'lucide-react';
import { toast } from 'sonner';
import {
  opsBridge,
  type AgentAdapterId,
  type HarnessReport,
  type PreflightReport,
  type ProjectRulesState,
  type RuntimePrereqs,
} from '@/bridge/ops';
import { Badge, Button, Card, StateBanner } from '@/components/ui/primitives';
import { useAppStore } from '@/stores/useAppStore';

const AGENT_LABELS: Record<AgentAdapterId, string> = {
  'claude-code': 'Claude Code',
  codex: 'Codex CLI',
  antigravity: 'Antigravity (Gemini)',
  cursor: 'Cursor',
  deepseek: 'DeepSeek Harness',
  workbuddy: 'WorkBuddy',
};

export function HarnessPage() {
  const { projectRoot } = useAppStore();
  const [agents, setAgents] = useState<Record<AgentAdapterId, boolean>>({
    'claude-code': false,
    antigravity: false,
    codex: false,
    cursor: false,
    deepseek: false,
    workbuddy: false,
  });
  const [harness, setHarness] = useState<HarnessReport | null>(null);
  const [prereqs, setPrereqs] = useState<RuntimePrereqs | null>(null);
  const [preflight, setPreflight] = useState<PreflightReport | null>(null);

  const [rules, setRules] = useState<ProjectRulesState | null>(null);
  const [rulesContent, setRulesContent] = useState('');
  const [selectedTargets, setSelectedTargets] = useState<string[]>([]);

  const [loading, setLoading] = useState(false);
  const [dsCmd, setDsCmd] = useState('');
  const [busy, setBusy] = useState<string | null>(null);

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const [detected, rt] = await Promise.all([
        opsBridge.detectInstalledAgents(),
        opsBridge.detectRuntimePrereqs(),
      ]);
      setAgents(detected);
      setPrereqs(rt);

      if (projectRoot) {
        const [h, pf, r] = await Promise.allSettled([
          opsBridge.configureHarness('status', projectRoot),
          opsBridge.runProjectPreflight(projectRoot),
          opsBridge.readProjectRules(projectRoot),
        ]);
        if (h.status === 'fulfilled') setHarness(h.value);
        if (pf.status === 'fulfilled') setPreflight(pf.value);
        if (r.status === 'fulfilled') {
          setRules(r.value);
          setRulesContent(r.value.content);
          setSelectedTargets(r.value.files.map((f) => f.path));
        }
      } else {
        setHarness(null);
        setPreflight(null);
        setRules(null);
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, [projectRoot]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const runHarness = async (
    action: 'on' | 'off' | 'sync' | `connect:${string}` | `disconnect:${string}`,
  ) => {
    if (!projectRoot) {
      toast.error('请先选择工作区');
      return;
    }
    setBusy(action);
    try {
      const res = await opsBridge.configureHarness(action, projectRoot);
      setHarness(res);
      if (res.errors.length > 0) {
        toast.warning(`执行完成但有告警：${res.errors.join('；')}`);
      } else {
        toast.success('Harness 配置已同步');
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(null);
    }
  };

  const handleSyncRules = async () => {
    if (!projectRoot) return;
    if (selectedTargets.length === 0) {
      toast.error('请至少勾选一个规则同步目标');
      return;
    }
    setBusy('sync-rules');
    try {
      const synced = await opsBridge.syncProjectRules(projectRoot, rulesContent, selectedTargets);
      toast.success(`已同步规则到 ${synced.length} 个客户端文件`);
      await loadAll();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(null);
    }
  };

  const handleGenDeepSeek = async () => {
    if (!projectRoot) return;
    setBusy('deepseek');
    try {
      const cmd = await opsBridge.configureDeepSeek(projectRoot);
      setDsCmd(cmd);
      await navigator.clipboard.writeText(cmd);
      toast.success('已生成 DeepSeek 启动命令并复制到剪贴板');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(null);
    }
  };

  const toggleTarget = (path: string) => {
    setSelectedTargets((prev) => (prev.includes(path) ? prev.filter((p) => p !== path) : [...prev, path]));
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="text-lg font-semibold tracking-tight">Harness 接管与规则同步</h1>
          <p className="text-xs text-[var(--fg-muted)]">
            自动检测本机 AI 客户端、一键注入影子 MCP/Hook 接管，并统一同步多端项目规则
          </p>
        </div>
        <Button variant="outline" size="sm" onClick={() => void loadAll()} disabled={loading}>
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
          重新检测
        </Button>
      </div>

      {!projectRoot && (
        <StateBanner
          kind="empty"
          title="未选择工作区"
          description="可查看本机 Agent 检测结果；选择工作区后即可开启一键接管与规则同步。"
        />
      )}

      <Card className="space-y-3 p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Plug className="h-4 w-4 text-[var(--fg-muted)]" />
            <span className="text-sm font-semibold">AI 客户端一键接管</span>
            {harness && (
              <Badge tone={harness.enabled ? 'success' : 'neutral'}>
                {harness.enabled ? `已启用 (${harness.agents.length})` : '未开启'}
              </Badge>
            )}
          </div>
          {projectRoot && (
            <div className="flex items-center gap-1.5">
              <Button variant="primary" size="sm" disabled={busy !== null} onClick={() => void runHarness('on')}>
                一键开启接管
              </Button>
              <Button variant="outline" size="sm" disabled={busy !== null} onClick={() => void runHarness('sync')}>
                立即同步
              </Button>
              <Button variant="outline" size="sm" disabled={busy !== null} onClick={() => void runHarness('off')}>
                关闭接管
              </Button>
            </div>
          )}
        </div>

        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
          {(Object.keys(AGENT_LABELS) as AgentAdapterId[]).map((id) => {
            const installed = Boolean(agents[id]);
            const connected = Boolean(harness?.agents.includes(id));
            return (
              <div
                key={id}
                className="flex items-center justify-between rounded-md border border-[var(--border)] px-3 py-2 text-xs"
              >
                <div>
                  <div className="font-medium">{AGENT_LABELS[id]}</div>
                  <div className="mt-0.5 flex items-center gap-1.5 text-[11px] text-[var(--fg-muted)]">
                    <span>{installed ? '本机已安装' : '未检测到'}</span>
                    {connected && <Badge tone="success">已接入</Badge>}
                  </div>
                </div>
                {projectRoot && installed && (
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={busy !== null}
                    onClick={() => void runHarness(connected ? `disconnect:${id}` : `connect:${id}`)}
                  >
                    {connected ? '断开' : '接入'}
                  </Button>
                )}
              </div>
            );
          })}
        </div>

        {harness && harness.errors.length > 0 && (
          <div className="rounded-md border border-amber-500/40 bg-amber-500/5 p-2.5 text-xs text-amber-700 dark:text-amber-300">
            <div className="flex items-center gap-1.5 font-medium">
              <ShieldAlert className="h-3.5 w-3.5" />
              接管告警
            </div>
            <ul className="mt-1 list-disc pl-4">
              {harness.errors.map((e, i) => (
                <li key={i}>{e}</li>
              ))}
            </ul>
          </div>
        )}
      </Card>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <Card className="space-y-2.5 p-4">
          <div className="flex items-center gap-2 text-sm font-semibold">
            <Cpu className="h-4 w-4 text-[var(--fg-muted)]" />
            运行前提与项目预检
          </div>
          {prereqs && (
            <div className="flex flex-wrap gap-1.5 text-xs">
              <Badge tone={prereqs.node ? 'success' : 'danger'}>Node {prereqs.node ? 'OK' : '缺失'}</Badge>
              <Badge tone={prereqs.npx ? 'success' : 'warning'}>npx {prereqs.npx ? 'OK' : '缺失'}</Badge>
              <Badge tone={prereqs.uvx ? 'success' : 'neutral'}>uvx {prereqs.uvx ? 'OK' : '未装'}</Badge>
              <Badge tone={prereqs.bundledSidecar ? 'success' : 'warning'}>
                Sidecar {prereqs.bundledSidecar ? '内置就绪' : '外部'}
              </Badge>
            </div>
          )}
          {preflight && (
            <div className="space-y-1 rounded-md bg-[var(--surface)]/50 p-2.5 text-xs">
              <div>
                技术栈：
                {[
                  preflight.hasVue && 'Vue',
                  preflight.hasElectron && 'Electron',
                  preflight.hasTauri && 'Tauri',
                  preflight.hasTsconfig && 'TypeScript',
                ]
                  .filter(Boolean)
                  .join(' / ') || '通用项目'}
              </div>
              <div>Lint 模式：{preflight.eslintMode || '未配置'}</div>
              <div>推荐类型检查：{preflight.recommendedTypecheck || '默认'}</div>
            </div>
          )}
        </Card>

        <Card className="space-y-3 p-4">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-sm font-semibold">
              <FileCode2 className="h-4 w-4 text-[var(--fg-muted)]" />
              项目规则统一同步
            </div>
            <Button
              variant="primary"
              size="sm"
              disabled={!projectRoot || busy !== null}
              onClick={() => void handleSyncRules()}
            >
              <Save className="h-3.5 w-3.5" />
              {busy === 'sync-rules' ? '同步中…' : '同步到勾选端'}
            </Button>
          </div>
          {rules && (
            <>
              <div className="flex flex-wrap gap-2">
                {rules.files.map((f) => (
                  <label
                    key={f.path}
                    className="inline-flex cursor-pointer items-center gap-1.5 rounded border border-[var(--border)] px-2 py-1 text-[11px]"
                  >
                    <input
                      type="checkbox"
                      checked={selectedTargets.includes(f.path)}
                      onChange={() => toggleTarget(f.path)}
                    />
                    <span className="font-mono">{f.path}</span>
                    {f.exists && <CheckCircle2 className="h-3 w-3 text-emerald-500" />}
                  </label>
                ))}
              </div>
              <textarea
                value={rulesContent}
                onChange={(e) => setRulesContent(e.target.value)}
                rows={8}
                className="w-full rounded-md border border-[var(--border)] bg-transparent p-2.5 font-mono text-xs leading-relaxed"
                placeholder="# Project AI Rules..."
              />
            </>
          )}
        </Card>
      </div>
    
      <Card className="space-y-2.5 p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-sm font-semibold">
            <Terminal className="h-4 w-4 text-[var(--fg-muted)]" />
            DeepSeek 独立启动命令
          </div>
          <Button variant="outline" size="sm" disabled={!projectRoot || busy !== null} onClick={() => void handleGenDeepSeek()}>
            生成并复制启动命令
          </Button>
        </div>
        {dsCmd && (
          <div className="flex items-center justify-between gap-2 rounded-md border border-[var(--border)] bg-[var(--surface)] px-3 py-2 font-mono text-xs">
            <span className="truncate">{dsCmd}</span>
            <Button
              variant="ghost"
              size="sm"
              onClick={() => {
                void navigator.clipboard.writeText(dsCmd);
                toast.success('已复制');
              }}
            >
              <Copy className="h-3.5 w-3.5" />
            </Button>
          </div>
        )}
      </Card>
    </div>
  );
}