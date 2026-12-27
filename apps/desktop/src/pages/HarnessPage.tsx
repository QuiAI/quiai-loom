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
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogTitle } from '@/components/ui/dialog';
import type { DirectoryWorkspace } from '@quiai/loom-protocol';
import { WorkspacePicker } from '@/components/WorkspacePicker';
import { Badge, Button, Card } from '@/components/ui/primitives';

const AGENT_LABELS: Record<AgentAdapterId, string> = {
  'claude-code': 'Claude Code',
  codex: 'Codex CLI',
  antigravity: 'Antigravity (Gemini)',
  cursor: 'Cursor',
  deepseek: 'DeepSeek Harness',
  workbuddy: 'WorkBuddy',
};

export function HarnessPage() {
  const [agents, setAgents] = useState<Record<AgentAdapterId, boolean>>({
    'claude-code': false,
    antigravity: false,
    codex: false,
    cursor: false,
    deepseek: false,
    workbuddy: false,
  });
  const [harness, setHarness] = useState<HarnessReport | null>(null);
  const [loading, setLoading] = useState(true);
  const [pending, requestConfirm] = useState<AgentAdapterId | 'off' | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const [detected, report] = await Promise.all([
        opsBridge.detectInstalledAgents(),
        opsBridge.configureHarness('status', ''),
      ]);
      setAgents(detected);
      setHarness(report);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const runHarness = async (
    action: 'on' | 'off' | 'sync' | `connect:${string}` | `disconnect:${string}`,
  ) => {
    setBusy(action);
    try {
      const res = await opsBridge.configureHarness(action, '');
      setHarness(res);
      if (res.errors.length > 0) {
        toast.warning(`执行完成但有告警：${res.errors.join('；')}`);
      } else {
        toast.success('AI 接入配置已同步');
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-base font-semibold">AI 接入与规则同步</h2>
          <p className="text-xs text-[var(--fg-muted)]">
            启动时自动为已检测的客户端配置 MCP 和 Hooks。关闭后不会自动重新开启。
          </p>
        </div>
        <Button variant="outline" size="sm" onClick={() => void loadAll()} disabled={loading || busy !== null}>
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
          重新检测
        </Button>
      </div>

      <Card className="space-y-3 p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Plug className="h-4 w-4 text-[var(--fg-muted)]" />
            <span className="text-sm font-semibold">客户端自动接入</span>
            {harness && (
              <Badge tone={harness.enabled ? 'success' : 'neutral'}>
                {harness.enabled ? `已启用 (${harness.agents.length})` : '未开启'}
              </Badge>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            {(!harness?.enabled || harness.project) && (
              <Button variant="primary" size="sm" disabled={loading || busy !== null} onClick={() => void runHarness('on')}>
                {harness?.project ? '改为跟随当前仓库' : '开启自动接入'}
              </Button>
            )}
            {harness?.enabled && <>
              <Button variant="outline" size="sm" disabled={loading || busy !== null} onClick={() => void runHarness('sync')}>
                立即同步
              </Button>
              <Button variant="outline" size="sm" disabled={loading || busy !== null} onClick={() => requestConfirm('off')}>
                关闭自动接入
              </Button>
            </>}
          </div>
        </div>
        {harness?.enabled && <p className="break-all text-xs text-[var(--fg-muted)]">
          {harness.project ? '已由 CLI 指定项目' : '按客户端的工作目录识别 Git 仓库。更新配置后，请重连 MCP。'}
        </p>}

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
                {installed && (
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={loading || busy !== null}
                    onClick={() => connected ? requestConfirm(id) : void runHarness(`connect:${id}`)}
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
              接入告警
            </div>
            <ul className="mt-1 list-disc pl-4">
              {harness.errors.map((e, i) => (
                <li key={i}>{e}</li>
              ))}
            </ul>
          </div>
        )}
      </Card>

      {pending && <Dialog open onOpenChange={open => { if (!open) requestConfirm(null); }}>
        <DialogContent>
          <DialogTitle>{pending === 'off' ? '关闭自动接入？' : `断开 ${AGENT_LABELS[pending]}？`}</DialogTitle>
          <DialogDescription>
            将移除{pending === 'off' ? '所有客户端' : '此客户端'}中由 Loom 自动配置的 MCP 和 Hooks，保留个人配置。重启后仍保持关闭。
          </DialogDescription>
          <DialogFooter>
            <Button variant="outline" onClick={() => requestConfirm(null)}>取消</Button>
            <Button variant="destructive" onClick={() => {
              requestConfirm(null);
              void runHarness(pending === 'off' ? 'off' : `disconnect:${pending}`);
            }}>{pending === 'off' ? '确认关闭' : '确认断开'}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>}

      <div>
        <h2 className="mb-1 text-sm font-semibold">项目设置</h2>
        <p className="mb-3 text-xs text-[var(--fg-muted)]">所选工作区仅用于预检、规则同步和 DeepSeek 启动命令。</p>
        <WorkspaceSettings />
      </div>
    </div>
  );
}

function WorkspaceSettings() {
  const [group, choose] = useState<DirectoryWorkspace>();
  return <>
    <WorkspacePicker selected={group} onGroup={choose} />
    {group?.folders.map((root,index)=><section className="mt-3" key={root}>
      <h3 className="mb-2 text-sm font-medium">{group.name}{group.folders.length>1 && ' · '+(index+1)}</h3>
      <ProjectSettings projectRoot={root} />
    </section>)}
  </>;
}

function ProjectSettings({ projectRoot }: { projectRoot: string }) {
  const [prereqs, setPrereqs] = useState<RuntimePrereqs | null>(null);
  const [preflight, setPreflight] = useState<PreflightReport | null>(null);

  const [rules, setRules] = useState<ProjectRulesState | null>(null);
  const [rulesContent, setRulesContent] = useState('');
  const [selectedTargets, setSelectedTargets] = useState<string[]>([]);

  const [dsCmd, setDsCmd] = useState('');
  const [busy, setBusy] = useState<string | null>(null);

  const loadAll = useCallback(async () => {
    try {
      setPrereqs(await opsBridge.detectRuntimePrereqs());
      if (projectRoot) {
        const [pf, r] = await Promise.allSettled([
          opsBridge.runProjectPreflight(projectRoot),
          opsBridge.readProjectRules(projectRoot),
        ]);
        if (pf.status === 'fulfilled') setPreflight(pf.value);
        if (r.status === 'fulfilled') {
          setRules(r.value);
          setRulesContent(r.value.content);
          setSelectedTargets(r.value.files.map((f) => f.path));
        }
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    }
  }, [projectRoot]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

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
                    <span className="font-mono">{f.path.split(/[\\/]/).pop()}</span>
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
            <span className="truncate">启动命令已生成</span>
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