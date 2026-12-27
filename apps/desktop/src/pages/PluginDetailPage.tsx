import type { PluginDoctorCheck, PluginDoctorResult } from '@quiai/loom-protocol';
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
import { needsManagedRuntime, PluginRuntimeSetup, useRuntimeJobs } from '@/components/PluginRuntimeSetup';
import { GraphifyPanel } from '@/components/GraphifyPanel';
import { GraphEnginePicker } from '@/components/GraphEnginePicker';
import { graphSelection, isGraphEngine } from '@/lib/graphEngines';
import { CodeGraphPanel } from '@/components/CodeGraphPanel';
import { PluginIcon } from '@/components/PluginIcon';
import { Badge, Button, Card, StateBanner } from '@/components/ui/primitives';
import { Input } from '@/components/ui/input';
import { DatabasePage } from '@/pages/DatabasePage';
import { SourceScope } from '@/components/SourceScope';
import { FeishuPage } from '@/pages/FeishuPage';
import { SentryPage } from '@/pages/SentryPage';
import { readDoctor, recordDoctor, usePluginHealth } from '@/stores/pluginHealth';
import { PluginDirectory } from '@/components/PluginDirectory';
import { pluginDirectory } from '@/lib/pluginDirectories';
import { useAppStore, usePluginDirectory } from '@/stores/useAppStore';

interface PluginLogRow {
  timestamp?: string;
  level?: string;
  message?: string;
  code?: string;
}

export function PluginDetailPage() {
  const { id = '' } = useParams();
  const pluginId = decodeURIComponent(id);
  const root = usePluginDirectory(pluginId);
  const plugins = useAppStore(state => state.plugins);
  const item = plugins.status === 'ready' && plugins.data.find(plugin => plugin.id === pluginId);
  if (plugins.status === 'error') return <StateBanner kind="error" message={plugins.error} />;
  if (!item) return plugins.status === 'loading' || plugins.status === 'idle'
    ? <StateBanner kind="loading" message="正在读取插件信息…" />
    : <StateBanner kind="empty" message="未找到插件" />;
  const required = item.scope === 'project';
  const configurable = required || ['context7', 'dbhub', 'flutter-dart', 'web-electron-verify'].includes(pluginId);
  const graph = isGraphEngine(pluginId);
  const details = (!required || root) && !item.directoryError && (graph ? <GraphDetails /> : <PluginDetails key={root} pluginId={pluginId} />);
  return (
    <div className="mx-auto flex max-w-5xl flex-col gap-4" key={pluginId}>
      <BackToMarket />
      {required && (!root || graph) && <h1 className="text-lg font-semibold">{graph ? '代码图谱' : item.name}</h1>}
      {configurable ? <PluginDirectory id={pluginId} error={item.directoryError}>{details}</PluginDirectory> : details}
    </div>
  );
}

function GraphDetails() {
  const { plugins } = useAppStore();
  const projectRoot = usePluginDirectory('codegraph');
  const [report, setReport] = useState<PluginDoctorResult>();
  const { active } = graphSelection(plugins.status === 'ready' ? plugins.data : []);
  useEffect(() => {
    if (report && active?.id === report.id) setReport(undefined);
  }, [report, active?.id]);
  return (
    <div className="mx-auto flex max-w-5xl flex-col gap-4">
      <GraphEnginePicker onChecked={setReport} />
      {active && projectRoot && <PluginDetails key={active.id} pluginId={active.id} initialReport={report?.id === active.id ? report : undefined} />}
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

function PluginDetails({ pluginId, initialReport }: { pluginId: string; initialReport?: PluginDoctorResult }) {
  const firstReport = useRef(initialReport);
  const checkedRevision = useRef<number | undefined>(undefined);
  const graph = isGraphEngine(pluginId);
  const runtimeJob = useRuntimeJobs(state => state[pluginId]);
  const installing = !!runtimeJob?.progress;
  const runtimeRevision = runtimeJob?.revision ?? 0;
  const { plugins, refreshPlugins: refresh } = useAppStore();
  const sentry = pluginId === 'sentry-observability';
  const projectRoot = usePluginDirectory(pluginId);
  const item = plugins.status === 'ready' ? plugins.data.find(p => p.id === pluginId) : undefined;
  const [reportedCircuit, setReportedCircuit] = useState<boolean>();
  const tripped = reportedCircuit ?? (item?.circuitOpen === true);
  const [doctorError, setDoctorError] = useState('');

  const [activeTab, setActiveTab] = useState<'doctor' | 'config' | 'logs'>('doctor');
  const [busy, setBusy] = useState<string | null>(null);
  const doctorInFlightRef = useRef(false);

  const [doctorChecks, setDoctorChecks] = useState<readonly PluginDoctorCheck[] | null>(null);
  const failed = doctorChecks?.filter(c => c.status === 'fail') ?? [];
  const enabling = busy === 'enable';
  const graphKeys = pluginId === 'graphify' ? ['python', 'graphify'] : ['codegraph', 'git'];
  const graphReady = graph && !tripped && busy !== 'doctor' && !installing && graphKeys.every(key =>
    doctorChecks?.some(check => check.key === key && check.status === 'pass'));
  const needsRuntime = needsManagedRuntime(pluginId, failed);
  const pilotMissing = doctorChecks?.some(check => check.key === 'qpilot-binary' && check.status === 'fail');
  const ready = item?.enabled && !tripped && !installing && !!doctorChecks?.length &&
    doctorChecks.every(check => check.status !== 'fail');

  const [configValues, setConfigValues] = useState<Record<string, unknown>>({});
  const [configLoaded, setConfigLoaded] = useState(false);

  const [logRows, setLogRows] = useState<PluginLogRow[] | null>(null);
  const [logsText, setLogsText] = useState('');

  const showReport = useCallback((report: PluginDoctorResult) => {
    recordDoctor(projectRoot, pluginId, report);
    setReportedCircuit(report.circuitOpen);
    setDoctorChecks(report.checks);
    setDoctorError('');
    setActiveTab('doctor');
    // Keep the market badge current after an install without unmounting the active graph.
    useAppStore.setState(state => {
      if (pluginDirectory(state.directories, pluginId) !== projectRoot || state.plugins.status !== 'ready') return state;
      const data = state.plugins.data.map(p => p.id === pluginId
        ? { ...p, doctorStatus: report.status, circuitOpen: report.circuitOpen ?? p.circuitOpen } : p);
      return { plugins: { status: 'ready', data } };
    });
  }, [projectRoot, pluginId]);

  const runDoctor = useCallback(async () => {
    if (doctorInFlightRef.current) return;
    doctorInFlightRef.current = true;
    setBusy('doctor');
    setDoctorError('');
    setActiveTab('doctor');
    try {
      showReport(await readDoctor(projectRoot, pluginId));
    } catch (err) {
      setDoctorChecks(null);
      const snapshot = await pluginsBridge.list(projectRoot);
      if (snapshot.status === 'ready') setReportedCircuit(snapshot.data.find(p => p.id === pluginId)?.circuitOpen);
      setDoctorError('自检失败，' + (err instanceof Error ? err.message : String(err)));
    } finally {
      doctorInFlightRef.current = false;
      setBusy(null);
    }
  }, [pluginId, projectRoot, showReport]);

  const toggle = async () => {
    if (!item) return;
    setBusy(item.enabled ? 'disable' : 'enable');
    setActiveTab('doctor');
    setDoctorError('');
    setDoctorChecks(null);
    try {
      const { report, warning } = await pluginsBridge.setEnabled(projectRoot, pluginId, !item.enabled);
      if (item.enabled) {
        setReportedCircuit(undefined);
        checkedRevision.current = undefined;
        toast.success('已停用插件');
      } else {
        checkedRevision.current = runtimeRevision;
        if (report) showReport(report);
        else await runDoctor(); // Older daemons return only the saved switch.
        if (warning) toast.warning(warning);
        else if (report?.status === 'pass' && !report.circuitOpen) toast.success('插件已启用，依赖检查通过');
      }
    } catch (err) {
      setDoctorError(err instanceof Error ? err.message : String(err));
      checkedRevision.current = undefined;
    } finally {
      await refresh();
      setBusy(null);
    }
  };

  const loadConfig = useCallback(async () => {
    setBusy('config');
    try {
      const res = (await pluginsBridge.configGet(projectRoot, pluginId)) as {
        values?: Record<string, unknown>;
      };
      const values = { ...res?.values };
      for (const field of item?.configSchema ?? []) if (field.secret) delete values[field.key];
      setConfigValues(values);
      setConfigLoaded(true);
      setActiveTab('config');
    } catch (err) {
      toast.error(`读取配置失败：${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setBusy(null);
    }
  }, [pluginId, projectRoot, item]);

  const saveConfig = async () => {
    setBusy('save-config');
    try {
      const values = { ...configValues };
      for (const field of item?.configSchema ?? []) if (field.secret && !values[field.key]) delete values[field.key];
      await pluginsBridge.configSet(projectRoot, pluginId, values);
      setConfigValues({});
      setConfigLoaded(false);
      toast.success('插件配置已保存');
      await refresh();
      await runDoctor();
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
        setLogsText('');
      } else {
        setLogRows(null);
        setLogsText(typeof res === 'string' ? res : JSON.stringify(res, null, 2));
      }
      setActiveTab('logs');
    } catch (err) {
      toast.error(`读取日志失败：${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setBusy(null);
    }
  }, [pluginId, projectRoot]);

  const runLifecycle = async (label: string, fn: () => Promise<unknown>) => {
    setBusy(label);
    try {
      const passed = await fn();
      if (passed === false) toast.warning('已解除熔断，自检仍有未通过的项目。');
      else toast.success(`${label}完成`);
    } catch (err) {
      toast.error(`${label}失败：${err instanceof Error ? err.message : String(err)}`);
    } finally {
      await refresh();
      setBusy(null);
    }
  };

  // Consume the enable report once. Opening an enabled detail or completing
  // an installation still needs a fresh probe, even after navigating away.
  useEffect(() => {
    if (item?.enabled === false && !enabling) checkedRevision.current = undefined;
    if (!item?.enabled || installing || checkedRevision.current === runtimeRevision) return;
    const installed = checkedRevision.current !== undefined && checkedRevision.current !== runtimeRevision;
    checkedRevision.current = runtimeRevision;
    setDoctorChecks(null);
    const health = usePluginHealth.getState();
    const report = installed && pluginDirectory(health.roots, pluginId) === projectRoot ? health.byId[pluginId]?.report : firstReport.current;
    firstReport.current = undefined;
    if (report) showReport(report);
    else void runDoctor();
  }, [item?.enabled, runDoctor, showReport, runtimeRevision, installing, enabling, projectRoot, pluginId]);

  const schemaMap = new Map((item?.configSchema ?? []).map((f) => [f.key, f]));
  const configKeys = Array.from(
    new Set([...(item?.configSchema ?? []).map((f) => f.key), ...Object.keys(configValues)]),
  );

  return (
    <div className={graph ? 'contents' : 'mx-auto flex max-w-5xl flex-col gap-4'}>

      <Card className="flex flex-wrap items-start justify-between gap-3 p-5">
        <div className="flex items-start gap-3">
          <PluginIcon pluginId={pluginId} className="h-10 w-10" />
          <div>
            <div className="flex flex-wrap items-center gap-2">
              {graph ? <h2 className="text-sm font-semibold">{item?.name}</h2>
                : <h1 className="text-lg font-semibold tracking-tight">{item?.name ?? pluginId}</h1>}
              {item?.version && <Badge tone="neutral">{graph && '插件 '}v{item.version}</Badge>}
              {sentry && <Badge>全局配置</Badge>}
              {tripped ? <Badge tone="danger">已熔断</Badge>
                : enabling || busy === 'doctor' ? <Badge>检查中</Badge>
                : item?.enabled && (failed.length > 0 || doctorError) ? <Badge tone="warning">已启用 · 未就绪</Badge>
                : !graph && item && (
                <Badge tone={item.enabled ? 'ok' : 'neutral'}>{item.enabled ? '已启用' : '已停用'}</Badge>
              )}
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
            disabled={!item || busy !== null || installing}
            onClick={() => void toggle()}
          >
            {enabling ? '正在检查依赖…' : item?.enabled ? '停用' : '启用'}
          </Button>}
          {!graph && !tripped && item?.enabled && <Button
            variant="outline"
            size="sm"
            disabled={busy !== null}
            onClick={() => void runLifecycle('重启插件', () => pluginsBridge.restart(projectRoot, pluginId))}
          >
            <RotateCcw className="h-3.5 w-3.5" />
            重启
          </Button>}
          {pluginId === 'quiteer-pilot' && item?.enabled && !tripped && !installing && (
            <>
              <Button
                variant="outline"
                size="sm"
                disabled={busy !== null}
                onClick={() =>
                  void runLifecycle(pilotMissing ? '安装 qpilot' : '升级 qpilot', async () => {
                    const res = await pluginsBridge.pluginData<{ message?: string }>(projectRoot, 'quiteer-pilot', {
                      action: 'upgrade',
                    });
                    if (res?.message) toast.message(res.message);
                    await runDoctor();
                  })
                }
              >
                <Download className="h-3.5 w-3.5" />
                {pilotMissing ? '一键安装 qpilot' : '一键升级'}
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
                    await runDoctor();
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

      {tripped && (
        <Card className="flex flex-wrap items-center justify-between gap-3 p-4">
          <div className="space-y-1">
            <p className="text-sm font-medium">连续调用失败，已暂停执行</p>
            <p className="text-xs text-[var(--fg-muted)]">仍可自检、查看日志或修改配置。解除熔断后会重新自检，缺失的组件需单独安装。</p>
          </div>
          <Button size="sm" disabled={busy !== null || installing} onClick={() =>
            void runLifecycle('解除熔断', async () => {
              const { passed, report } = await pluginsBridge.recover(projectRoot, pluginId);
              if (report) showReport(report as PluginDoctorResult);
              else await runDoctor();
              return passed;
            })
          }>解除熔断并自检</Button>
        </Card>
      )}
      {item?.enabled && !tripped && !installing && !busy && failed.length > 0 && (
        <div role="status" className="rounded-lg border border-amber-500/30 bg-amber-500/5 px-4 py-3 text-xs">
          <p className="font-medium">还需处理 {failed.map(c => c.label || c.key).join('、')}</p>
          <p className="mt-1 text-[var(--fg-muted)]">
            {needsRuntime ? '点击下方「一键安装运行环境」，安装完成后会自动复查。'
              : pilotMissing ? '点击上方「一键安装 qpilot」，安装完成后会自动复查。'
              : pluginId === 'quiteer-plugin-feishu-tables' ? '在下方扫码登录，首次登录会自动安装飞书 CLI。'
              : failed[0].detail || '请查看下方检查结果。'}
          </p>
        </div>
      )}
      {installing && (pluginId === 'quiteer-pilot' || pluginId === 'quiteer-plugin-feishu-tables')
        ? <StateBanner kind="loading" message={runtimeJob?.progress} />
        : (needsRuntime || installing) && <PluginRuntimeSetup id={pluginId} checking={busy !== null} />}
      {graphReady && item?.enabled && projectRoot && (pluginId === 'graphify'
        ? <GraphifyPanel projectRoot={projectRoot} />
        : <CodeGraphPanel projectRoot={projectRoot} />)}

      {/* Action Tabs */}
      <div className="flex flex-wrap items-center gap-2">
        <Button
          variant={activeTab === 'doctor' ? 'primary' : 'outline'}
          size="sm"
          disabled={busy !== null || installing}
          onClick={() => void runDoctor()}
        >
          {busy === 'doctor' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Stethoscope className="h-3.5 w-3.5" />}
          Doctor 自检
        </Button>
        <Button
          variant={activeTab === 'config' ? 'primary' : 'outline'}
          size="sm"
          disabled={busy !== null || installing}
          onClick={() => void loadConfig()}
        >
          {busy === 'config' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <SlidersHorizontal className="h-3.5 w-3.5" />}
          插件配置
        </Button>
        <Button
          variant={activeTab === 'logs' ? 'primary' : 'outline'}
          size="sm"
          disabled={busy !== null || installing}
          onClick={() => void loadLogs()}
        >
          {busy === 'logs' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Terminal className="h-3.5 w-3.5" />}
          运行日志
        </Button>
      </div>

      {/* Tab Content: Doctor */}
      {activeTab === 'doctor' && (
        <Card className="space-y-2.5 p-4">
          <div className="text-sm font-semibold">健康自检结果</div>
          {(busy === 'doctor' || enabling) && <StateBanner kind="loading" message="正在检查运行依赖与连接状态…" />}
          {doctorError ? <StateBanner kind="error" message={doctorError} /> : doctorChecks && doctorChecks.length > 0 ? (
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
          ) : !busy && !item?.enabled && (
            <StateBanner kind="empty" message="启用时会自动检查依赖，点击安装后才会下载组件。" />
          )}
        </Card>
      )}

      {activeTab === 'doctor' && ready && pluginId === 'dbhub' && <DatabasePage />}
      {activeTab === 'doctor' && ready && sentry && <SentryPage />}
      {activeTab === 'doctor' && item?.enabled && !tripped && !installing && pluginId === 'quiteer-plugin-feishu-tables' && <SourceScope>{(root,workspace) => <FeishuPage projectRoot={root} workspace={workspace} onConnected={() => void runDoctor()} />}</SourceScope>}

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
