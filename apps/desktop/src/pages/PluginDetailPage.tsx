import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  Download,
  Loader2,
  RotateCcw,
  Sparkles,
  Save,
  SlidersHorizontal,
  Stethoscope,
  Terminal,
  Trash2,
  XCircle,
} from 'lucide-react';
import { toast } from 'sonner';
import { pluginsBridge } from '@/bridge/plugins';
import { GraphRuntimeSetup, useGraphJobs } from '@/components/GraphRuntimeSetup';
import { GraphifyPanel } from '@/components/GraphifyPanel';
import { GraphEnginePicker } from '@/components/GraphEnginePicker';
import { graphSelection, isGraphEngine } from '@/lib/graphEngines';
import { CodeGraphPanel } from '@/components/CodeGraphPanel';
import { PluginIcon } from '@/components/PluginIcon';
import { Badge, Button, Card, StateBanner } from '@/components/ui/primitives';
import { Input } from '@/components/ui/input';
import { DatabasePage } from '@/pages/DatabasePage';
import { FeishuPage } from '@/pages/FeishuPage';
import { SentryPage } from '@/pages/SentryPage';
import { useAppStore } from '@/stores/useAppStore';

interface PluginLogRow {
  timestamp?: string;
  level?: string;
  message?: string;
  code?: string;
}

interface DoctorCheck {
  key?: string;
  label?: string;
  status?: 'pass' | 'warn' | 'fail' | string;
  version?: string;
  detail?: string;
  installCmd?: string;
}

export function PluginDetailPage() {
  const { id = '' } = useParams();
  const pluginId = decodeURIComponent(id);
  const { plugins, projectRoot } = useAppStore();
  if (!isGraphEngine(pluginId)) return <PluginDetails key={pluginId} pluginId={pluginId} />;

  const { active } = graphSelection(plugins.status === 'ready' ? plugins.data : []);
  return (
    <div className="mx-auto flex max-w-5xl flex-col gap-4" key={projectRoot}>
      <BackToMarket />
      <GraphEnginePicker />
      {active && projectRoot && <PluginDetails key={active.id} pluginId={active.id} />}
    </div>
  );
}

function BackToMarket() {
  return (
    <Link to="/tools" className="inline-flex items-center gap-1.5 self-start text-xs text-[var(--fg-muted)] hover:text-[var(--fg)]">
      <ArrowLeft className="h-3.5 w-3.5" /> 返回插件市场
    </Link>
  );
}

function PluginDetails({ pluginId }: { pluginId: string }) {
  const graph = isGraphEngine(pluginId);
  const graphJob = useGraphJobs(state => graph ? state[pluginId] : undefined);
  const installing = !!graphJob?.progress;
  const graphRevision = graphJob?.revision ?? 0;
  const { plugins, projectRoot, refreshPlugins } = useAppStore();
  const item = plugins.status === 'ready' ? plugins.data.find((p) => p.id === pluginId) : undefined;

  const [activeTab, setActiveTab] = useState<'doctor' | 'config' | 'logs'>('doctor');
  const [busy, setBusy] = useState<string | null>(null);
  const doctorInFlightRef = useRef(false);

  const [doctorChecks, setDoctorChecks] = useState<DoctorCheck[] | null>(null);
  const [doctorRaw, setDoctorRaw] = useState('');
  const graphKeys = pluginId === 'graphify' ? ['python', 'graphify'] : ['codegraph', 'git'];
  const graphReady = graph && busy !== 'doctor' && !installing && graphKeys.every(key =>
    doctorChecks?.some(check => check.key === key && check.status === 'pass'));
  const needsRuntime = graph && doctorChecks?.some(check =>
    check.status === 'fail' && check.key !== 'git' && graphKeys.includes(check.key ?? ''));

  const [configValues, setConfigValues] = useState<Record<string, unknown>>({});
  const [configLoaded, setConfigLoaded] = useState(false);

  const [logRows, setLogRows] = useState<PluginLogRow[] | null>(null);
  const [logsText, setLogsText] = useState('');

  const runDoctor = useCallback(async () => {
    if (doctorInFlightRef.current) return;
    doctorInFlightRef.current = true;
    setBusy('doctor');
    setDoctorRaw('');
    try {
      const res = (await pluginsBridge.doctor(projectRoot, pluginId)) as {
        checks?: DoctorCheck[];
      } | DoctorCheck[];
      if (Array.isArray(res)) {
        setDoctorChecks(res);
        setDoctorRaw('');
      } else if (res && Array.isArray(res.checks)) {
        setDoctorChecks(res.checks);
        setDoctorRaw('');
      } else {
        setDoctorChecks(null);
        setDoctorRaw(typeof res === 'string' ? res : JSON.stringify(res, null, 2));
      }
      setActiveTab('doctor');
    } catch (err) {
      setDoctorChecks(null);
      toast.error(`自检失败：${err instanceof Error ? err.message : String(err)}`);
    } finally {
      doctorInFlightRef.current = false;
      setBusy(null);
    }
  }, [pluginId, projectRoot]);

  const loadConfig = useCallback(async () => {
    setBusy('config');
    try {
      const res = (await pluginsBridge.configGet(projectRoot, pluginId)) as {
        values?: Record<string, unknown>;
      };
      setConfigValues(res?.values && typeof res.values === 'object' ? { ...res.values } : {});
      setConfigLoaded(true);
      setActiveTab('config');
    } catch (err) {
      toast.error(`读取配置失败：${err instanceof Error ? err.message : String(err)}`);
    } finally {
      doctorInFlightRef.current = false;
      setBusy(null);
    }
  }, [pluginId, projectRoot]);

  const saveConfig = async () => {
    setBusy('save-config');
    try {
      await pluginsBridge.configSet(projectRoot, pluginId, configValues);
      toast.success('插件配置已保存');
      await refreshPlugins();
    } catch (err) {
      toast.error(`保存配置失败：${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setBusy(null);
    }
  };

  const loadLogs = useCallback(async () => {
    setBusy('logs');
    try {
      const res = await pluginsBridge.logs(projectRoot, pluginId);
      if (Array.isArray(res)) {
        setLogRows(res as PluginLogRow[]);
        setLogRows(null);
    setLogsText('');
      } else {
        setLogRows(null);
        setLogsText(typeof res === 'string' ? res : JSON.stringify(res, null, 2));
      }
      setActiveTab('logs');
    } catch (err) {
      toast.error(`读取日志失败：${err instanceof Error ? err.message : String(err)}`);
    } finally {
      doctorInFlightRef.current = false;
      setBusy(null);
    }
  }, [pluginId, projectRoot]);

  const runLifecycle = async (label: string, fn: () => Promise<unknown>) => {
    setBusy(label);
    try {
      await fn();
      toast.success(`${label}完成`);
    } catch (err) {
      toast.error(`${label}失败：${err instanceof Error ? err.message : String(err)}`);
    } finally {
      // The workspace toggle can succeed even if the subsequent Harness sync fails.
      await refreshPlugins();
      setBusy(null);
    }
  };

  // Auto-load doctor checks when entering a plugin detail page
  useEffect(() => {
    if (installing || pluginId === 'sentry-observability' || pluginId === 'dbhub' || pluginId.includes('feishu')) return;
    setDoctorChecks(null);
    setDoctorRaw('');
    setConfigLoaded(false);
    setLogRows(null);
    setLogsText('');
    void runDoctor();
  }, [pluginId, runDoctor, graphRevision, installing]);

  if (pluginId === 'sentry-observability') {
    return (
      <div className="space-y-3">
        <BackToMarket />
        <SentryPage />
      </div>
    );
  }
  if (pluginId === 'dbhub') {
    return (
      <div className="space-y-3">
        <BackToMarket />
        <DatabasePage />
      </div>
    );
  }
  if (pluginId.includes('feishu') && item?.enabled) {
    return (
      <div className="space-y-3">
        <BackToMarket />
        <Button variant="outline" size="sm" disabled={busy !== null}
          onClick={() => void runLifecycle('停用插件', () => pluginsBridge.setEnabled(projectRoot, pluginId, false))}>
          停用
        </Button>
        <FeishuPage />
      </div>
    );
  }

  const schemaMap = new Map((item?.configSchema ?? []).map((f) => [f.key, f]));
  const configKeys = Array.from(
    new Set([...(item?.configSchema ?? []).map((f) => f.key), ...Object.keys(configValues)]),
  );

  return (
    <div className={graph ? 'contents' : 'mx-auto flex max-w-5xl flex-col gap-4'}>
      {!graph && <BackToMarket />}

      <Card className="flex flex-wrap items-start justify-between gap-3 p-5">
        <div className="flex items-start gap-3">
          <PluginIcon pluginId={pluginId} className="h-10 w-10" />
          <div>
            <div className="flex flex-wrap items-center gap-2">
              {graph ? <h2 className="text-sm font-semibold">{item?.name}</h2>
                : <h1 className="text-lg font-semibold tracking-tight">{item?.name ?? pluginId}</h1>}
              {item?.version && <Badge tone="neutral">{graph && '插件 '}v{item.version}</Badge>}
              {!graph && <Badge tone={item?.enabled ? 'ok' : 'neutral'}>{item?.enabled ? '已启用' : '已停用'}</Badge>}
            </div>
            <p className="mt-1 text-xs text-[var(--fg-muted)]">
              {graph ? graphReady ? '运行环境已就绪' : busy === 'doctor' ? '正在检查运行环境…'
                : '请先完成下方环境检查。' : item?.description ?? pluginId}
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          {!graph && <Button
            variant={item?.enabled ? 'outline' : 'primary'}
            size="sm"
            disabled={busy !== null}
            onClick={() =>
              void runLifecycle(item?.enabled ? '停用插件' : '启用插件', () =>
                pluginsBridge.setEnabled(projectRoot, pluginId, !item?.enabled),
              )
            }
          >
            {item?.enabled ? '停用' : '启用'}
          </Button>}
          {!graph && <Button
            variant="outline"
            size="sm"
            disabled={busy !== null}
            onClick={() => void runLifecycle('重启插件', () => pluginsBridge.restart(projectRoot, pluginId))}
          >
            <RotateCcw className="h-3.5 w-3.5" />
            重启
          </Button>}
          {pluginId === 'quiteer-pilot' && (
            <>
              <Button
                variant="outline"
                size="sm"
                disabled={busy !== null}
                onClick={() =>
                  void runLifecycle('升级 qpilot', async () => {
                    const res = await pluginsBridge.pluginData<{ message?: string }>(projectRoot, 'quiteer-pilot', {
                      action: 'upgrade',
                    });
                    if (res?.message) toast.message(res.message);
                    void runDoctor();
                  })
                }
              >
                <Download className="h-3.5 w-3.5" />
                一键升级
              </Button>
              <Button
                variant="outline"
                size="sm"
                disabled={busy !== null}
                onClick={() =>
                  void runLifecycle('同步 qpilot Skill', async () => {
                    const res = await pluginsBridge.pluginData<{ message?: string }>(projectRoot, 'quiteer-pilot', {
                      action: 'install-skill',
                    });
                    if (res?.message) toast.message(res.message);
                    void runDoctor();
                  })
                }
              >
                <Sparkles className="h-3.5 w-3.5" />
                同步 Skill
              </Button>
            </>
          )}
          {(!graph || graphReady) && <Button
            variant="outline"
            size="sm"
            disabled={busy !== null}
            onClick={() => void runLifecycle('清理缓存', () => pluginsBridge.clearCache(projectRoot, pluginId))}
          >
            <Trash2 className="h-3.5 w-3.5" />
            清缓存
          </Button>}
        </div>
      </Card>

      {(needsRuntime || installing) && <GraphRuntimeSetup id={pluginId} checking={busy === 'doctor'} />}
      {graphReady && item?.enabled && projectRoot && (pluginId === 'graphify'
        ? <GraphifyPanel projectRoot={projectRoot} />
        : <CodeGraphPanel projectRoot={projectRoot} />)}

      {/* Action Tabs */}
      <div className="flex flex-wrap items-center gap-2">
        <Button
          variant={activeTab === 'doctor' ? 'primary' : 'outline'}
          size="sm"
          disabled={busy === 'doctor' || installing}
          onClick={() => void runDoctor()}
        >
          {busy === 'doctor' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Stethoscope className="h-3.5 w-3.5" />}
          Doctor 自检
        </Button>
        <Button
          variant={activeTab === 'config' ? 'primary' : 'outline'}
          size="sm"
          disabled={busy === 'config' || installing}
          onClick={() => void loadConfig()}
        >
          {busy === 'config' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <SlidersHorizontal className="h-3.5 w-3.5" />}
          插件配置
        </Button>
        <Button
          variant={activeTab === 'logs' ? 'primary' : 'outline'}
          size="sm"
          disabled={busy === 'logs' || installing}
          onClick={() => void loadLogs()}
        >
          {busy === 'logs' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Terminal className="h-3.5 w-3.5" />}
          运行日志
        </Button>
        <Button
          variant="ghost"
          size="sm"
          disabled={busy !== null || installing}
          onClick={() =>
            void runLifecycle('熔断恢复', async () => {
              await pluginsBridge.recover(projectRoot, pluginId);
              await runDoctor();
            })
          }
        >
          熔断恢复
        </Button>
      </div>

      {/* Tab Content: Doctor */}
      {activeTab === 'doctor' && (
        <Card className="space-y-2.5 p-4">
          <div className="text-sm font-semibold">健康自检结果</div>
          {busy === 'doctor' && <StateBanner kind="loading" message="正在运行插件自检…" />}
          {doctorChecks && doctorChecks.length > 0 ? (
            <div className="space-y-2">
              {doctorChecks.map((c, idx) => (
                <div
                  key={c.key ?? idx}
                  className="flex flex-col gap-1 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3.5 py-2.5 text-xs"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 font-medium">
                      {c.status === 'pass' ? (
                        <CheckCircle2 className="h-4 w-4 text-[var(--ok-fg)]" />
                      ) : c.status === 'warn' ? (
                        <AlertTriangle className="h-4 w-4 text-amber-500" />
                      ) : (
                        <XCircle className="h-4 w-4 text-[var(--danger-fg)]" />
                      )}
                      <span>{c.label ?? c.key ?? '检查项'}</span>
                    </div>
                    {c.version && <Badge tone="ok">{c.version}</Badge>}
                  </div>
                  {c.detail && <div className="pl-6 text-[var(--fg-muted)]">{c.detail}</div>}
                  {c.installCmd && !graph && (
                    <div className="ml-6 mt-1 rounded border border-[var(--border)] bg-[var(--bg)] px-2.5 py-1.5 font-mono text-[11px]">
                      {c.installCmd}
                    </div>
                  )}
                </div>
              ))}
            </div>
          ) : doctorRaw ? (
            <pre className="max-h-96 overflow-auto whitespace-pre-wrap rounded-md bg-[var(--surface)] p-3 font-mono text-xs">
              {doctorRaw}
            </pre>
          ) : (
            busy !== 'doctor' && <StateBanner kind="empty" message="点击「Doctor 自检」检查运行依赖与连接状态" />
          )}
        </Card>
      )}

      {/* Tab Content: Editable Config Form */}
      {activeTab === 'config' && (
        <Card className="space-y-3 p-4">
          <div className="flex items-center justify-between">
            <span className="text-sm font-semibold">插件配置</span>
            {configLoaded && configKeys.length > 0 && (
              <Button variant="primary" size="sm" disabled={busy === 'save-config'} onClick={() => void saveConfig()}>
                <Save className="h-3.5 w-3.5" />
                {busy === 'save-config' ? '保存中…' : '保存配置'}
              </Button>
            )}
          </div>
          {!configLoaded ? (
            <StateBanner kind="loading" message="读取配置中…" />
          ) : configKeys.length === 0 ? (
            <StateBanner kind="empty" message="该插件暂无需要手动调整的配置项。" />
          ) : (
            <div className="space-y-3">
              {configKeys.map((key) => {
                const schema = schemaMap.get(key);
                const val = configValues[key] ?? schema?.default;
                const isBool = schema?.type === 'boolean' || typeof val === 'boolean';
                const isNum = schema?.type === 'number' || typeof val === 'number';
                const isSecret = Boolean(schema?.secret);
                const label = schema?.label ? `${schema.label} (${key})` : key;
                if (isBool) {
                  return (
                    <label
                      key={key}
                      className="flex cursor-pointer items-center justify-between rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3.5 py-2.5 text-xs"
                    >
                      <span className="font-medium">{label}</span>
                      <input
                        type="checkbox"
                        checked={Boolean(val)}
                        onChange={(e) => setConfigValues((prev) => ({ ...prev, [key]: e.target.checked }))}
                      />
                    </label>
                  );
                }
                return (
                  <label key={key} className="block space-y-1 text-xs">
                    <span className="font-medium text-[var(--fg-muted)]">
                      {label}
                      {schema?.required === false ? ' · 选填' : ''}
                    </span>
                    <Input
                      type={isSecret ? 'password' : isNum ? 'number' : 'text'}
                      placeholder={isSecret ? '输入密钥（留空不修改）…' : ''}
                      value={val == null ? '' : String(val)}
                      onChange={(e) =>
                        setConfigValues((prev) => ({
                          ...prev,
                          [key]: isNum ? Number(e.target.value) : e.target.value,
                        }))
                      }
                    />
                  </label>
                );
              })}
            </div>
          )}
        </Card>
      )}

      {/* Tab Content: Human-Readable Logs */}
      {activeTab === 'logs' && (
        <Card className="space-y-2.5 p-4">
          <div className="flex items-center justify-between">
            <span className="text-sm font-semibold">运行日志</span>
            {logRows && <Badge tone="neutral">{logRows.length} 条</Badge>}
          </div>
          {logRows && logRows.length > 0 ? (
            <div className="max-h-96 divide-y divide-[var(--border)]/60 overflow-auto rounded-lg border border-[var(--border)] bg-[var(--bg)]">
              {logRows.map((row, idx) => (
                <div key={idx} className="flex items-start gap-2.5 px-3 py-2 text-xs">
                  <span className="shrink-0 font-mono text-[11px] text-[var(--fg-muted)]">
                    {row.timestamp ? new Date(row.timestamp).toLocaleTimeString([], { hour12: false }) : '—'}
                  </span>
                  <Badge tone={row.level === 'error' ? 'danger' : 'neutral'}>
                    {(row.level || 'info').toUpperCase()}
                  </Badge>
                  <div className="min-w-0 flex-1 break-words text-[var(--fg)]">
                    {row.message || '—'}
                    {row.code && (
                      <span className="ml-2 font-mono text-[10px] text-[var(--fg-muted)]">[{row.code}]</span>
                    )}
                  </div>
                </div>
              ))}
            </div>
          ) : logsText ? (
            <pre className="max-h-96 overflow-auto whitespace-pre-wrap rounded-md border border-[var(--border)] bg-[var(--bg)] p-3 font-mono text-xs">
              {logsText}
            </pre>
          ) : (
            <StateBanner kind="empty" message="暂无运行日志" />
          )}
        </Card>
      )}
    </div>
  );
}
