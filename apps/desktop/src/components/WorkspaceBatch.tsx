import { useLayoutEffect, useRef, useState } from 'react';
import type { DirectoryWorkspace, PluginDoctorResult } from '@quiai/loom-protocol';
import { useAppStore } from '@/stores/useAppStore';
import { opsBridge } from '@/bridge/ops';
import { pluginsBridge } from '@/bridge/plugins';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Badge, Button, Card } from '@/components/ui/primitives';
import { graphEngines, isGraphEngine } from '@/lib/graphEngines';

const labels = {
  doctor: '批量自检', enable: '批量启用', status: '图谱状态', build: '批量建图', sync: '增量更新',
  query: '搜索符号', callers: '上游调用', callees: '下游调用', impact: '两层影响范围', 'god-nodes': '查看关键节点',
  worktrees: '查看工作树', snapshots: '查看快照', create: '为全部仓库创建快照',
  scan: '扫描依赖', devices: '查看设备', 'attach-check': '检查调试连接',
};
type Action = keyof typeof labels;
const queries = ['query', 'callers', 'callees', 'impact'] as const;
const actions = new Map<string, Action[]>([
  ['codegraph', ['enable', 'status', 'build', 'sync']],
  ['graphify', ['enable', 'status', 'build', 'god-nodes']],
  ['git-safety', ['enable', 'worktrees', 'snapshots', 'create']],
  ['context7', ['enable', 'scan']], ['flutter-dart', ['enable', 'devices']], ['web-electron-verify', ['enable', 'attach-check']],
]);
const tones = { ok: '成功', warning: '注意', danger: '失败' };
type Result = { tone: keyof typeof tones; text: string };
const invalidReply = '未收到有效结果，请检查插件版本后重试。';

function result(text: string, warning = false): Result {
  return { tone: warning ? 'warning' : 'ok', text };
}

function list<T>(items: T[], unit: string, describe: (item: T) => string) {
  if (!Array.isArray(items)) throw new Error(invalidReply);
  const limit = 100;
  const more = items.length > limit ? `（仅显示前 ${limit} 条）` : '';
  return [`${items.length} ${unit}${more}`, ...items.slice(0, limit).map(describe)].join('\n');
}

function diagnosis(report: PluginDoctorResult, prefix = ''): Result {
  const lines = report.checks.map(check => [
    { pass: '通过', warn: '注意', fail: '失败' }[check.status], check.label, check.version, check.detail, check.installCmd,
  ].filter(Boolean).join(' · '));
  if (report.circuitOpen) lines.unshift('插件已熔断，请在插件详情中恢复。');
  return {
    tone: report.status === 'fail' || report.circuitOpen ? 'danger' : report.status === 'warn' ? 'warning' : 'ok',
    text: prefix + (lines.join('\n') || '没有自检项'),
  };
}

async function pluginResult(root: string, id: string, action: Action, arg: string, signal: AbortSignal): Promise<Result> {
  // Some CLI adapters retain their own result envelope inside the desktop reply.
  async function read<T>(args = arg ? [action, arg] : [action]): Promise<T> {
    signal.throwIfAborted();
    const raw = await pluginsBridge.pluginData(root, id, { args });
    if (raw.ok === false || raw.incomplete) throw new Error(String(raw.message || raw.code || '结果不完整，请检查插件后重试。'));
    return (raw.result ?? raw) as T;
  }

  if (action === 'scan') {
    const data = await read<{ manifests: string[]; libraries: { name: string; version?: string; manifest: string }[] }>();
    if (!Array.isArray(data.manifests)) throw new Error(invalidReply);
    return result(`${data.manifests.length} 份清单 · ` + list(data.libraries, '项依赖', lib =>
      [lib.name, lib.version, lib.manifest].filter(Boolean).join(' · ')));
  }
  if (action === 'devices') {
    const data = await read<{ devices: { id: string; name: string }[]; targetDeviceId?: string; targetAvailable?: boolean }>();
    const missing = data.targetAvailable === false;
    return result((missing ? `请连接目标设备 ${data.targetDeviceId}\n` : '') +
      list(data.devices, '台设备', device => `${device.name} · ${device.id}`), missing);
  }
  if (action === 'attach-check') {
    const data = await read<{ page: string; endpoint: string; backend: string }>();
    if (data.page) return result([data.page, data.endpoint, data.backend].filter(Boolean).join(' · '));
  } else if (action === 'god-nodes') {
    const status = await read<{ builtAt: string | null }>(['status']);
    if (status.builtAt === null) return result('尚无图谱，请先建图。', true);
    if (!status.builtAt) throw new Error(invalidReply);
    const hits = await read<{ node: { id: string; label?: string; source_file?: string; source_location?: string }; degree: number }[]>();
    return result(list(hits, '个关键节点', ({ node, degree }) =>
      [node.label || node.id, `${degree} 条连接`, node.source_file, node.source_location].filter(Boolean).join(' · ')));
  } else if (arg) {
    const data = await read<{ items: { name: string; kind?: string; filePath: string; startLine: number }[]; limit?: number }>();
    return result(list(data.items, data.limit ? `条结果（上限 ${data.limit}）` : '条结果',
      hit => [hit.name, hit.kind, `${hit.filePath}:${hit.startLine}`].filter(Boolean).join(' · ')));
  } else if (id === 'graphify') {
    const data = await read<{ builtAt: string | null; nodes: number; edges: number; diagnostics?: string[] }>();
    if (data.builtAt === null) return result('尚无图谱，请先建图。', true);
    if (data.builtAt && [data.nodes, data.edges].every(Number.isInteger)) {
      return result([`${data.nodes} 个节点 · ${data.edges} 条关系 · ${data.builtAt}`,
        ...(data.diagnostics ?? [])].join('\n'), !!data.diagnostics?.length);
    }
  } else {
    const data = await read<{ built: boolean; stale: boolean; fileCount: number; nodeCount: number; edgeCount: number }>();
    if (data.built === false) return result('尚无索引，请先建图。', true);
    if (data.built && [data.fileCount, data.nodeCount, data.edgeCount].every(Number.isInteger)) {
      const stats = `${data.fileCount} 个文件 · ${data.nodeCount} 个节点 · ${data.edgeCount} 条关系`;
      return result(`${data.stale ? '请增量更新' : '索引已就绪'} · ${stats}`, data.stale);
    }
  }
  throw new Error(invalidReply);
}

async function execute(root: string, id: string, action: Action, arg: string, signal: AbortSignal): Promise<Result> {
  if (!root.trim()) throw new Error('目录路径为空，请在工作区设置中检查。');
  if (action === 'doctor') return diagnosis(await pluginsBridge.doctor(root, id));
  if (action === 'worktrees') {
    const trees = await opsBridge.listGitWorktrees(root);
    if (!trees.length) return result('未读取到工作树，请在桌面端检查 Git 仓库目录。', true);
    return result(list(trees, '个工作树', tree => `${tree.branch} · ${tree.path}`));
  }

  const plugins = await pluginsBridge.list(root);
  signal.throwIfAborted();
  if (plugins.status !== 'ready') throw new Error(plugins.status === 'error' ? plugins.error : '无法读取插件列表，请检查项目目录。');
  const target = plugins.data.find(p => p.id === id);
  if (!target) throw new Error(`未找到插件 ${id}，请检查安装状态。`);
  if (isGraphEngine(id)) {
    const conflict = plugins.data.find(p => p.enabled && p.id !== id &&
      (isGraphEngine(p.id) || p.conflictsWith?.includes(id) || target.conflictsWith?.includes(p.id)));
    if (conflict) throw new Error(`与已启用的「${conflict.name}」冲突，请先在该仓库处理冲突。`);
  }
  if (target.circuitOpen) throw new Error('插件已熔断，请在插件详情中自检并恢复。');
  if (action === 'enable') {
    if (target.enabled) return result('已启用，无需更改。');
    const { report, warning } = await pluginsBridge.setEnabled(root, id, true, false);
    const enabled = report ? diagnosis(report, '已启用\n') : result('已启用');
    if (!warning) return enabled;
    return { tone: enabled.tone === 'danger' ? 'danger' : 'warning', text: enabled.text + '\n' + warning };
  }
  if (!target.enabled) throw new Error(`「${target.name}」已停用，请先批量启用。`);
  if (action === 'snapshots') {
    return result(list(await opsBridge.listSafetySnapshots(root), '个快照', snap => `${snap.sha.slice(0, 7)} · ${snap.refName}`));
  }
  if (action === 'create') {
    const snap = await opsBridge.createSafetySnapshot(root, arg);
    return result(`${snap.sha} · ${snap.refName}` + (snap.untrackedOmitted ? '\n未包含未跟踪文件，请单独备份。' : ''), snap.untrackedOmitted);
  }
  return pluginResult(root, id, action, arg, signal);
}

export function WorkspaceBatch({ group, plugin }: { group: DirectoryWorkspace; plugin: string }) {
  return <Batch key={JSON.stringify([plugin, group.name, group.folders])} group={group} plugin={plugin} />;
}

function Batch({ group: { name, folders }, plugin }: { group: DirectoryWorkspace; plugin: string }) {
  const [id, setId] = useState(plugin);
  const [symbol, setSymbol] = useState('');
  const [label, setLabel] = useState('');
  const [confirm, setConfirm] = useState<'create' | 'enable'>();
  const [title, setTitle] = useState('');
  const [rows, setRows] = useState<Result[]>([]);
  const running = useRef<AbortController | null>(null);
  useLayoutEffect(() => () => running.current?.abort(), []);
  const busy = !!title && rows.length < folders.length;
  const disabled = busy || !folders.length;
  const invalid = symbol.trim().startsWith('-');

  async function run(action: Action, arg = '') {
    if (running.current || disabled) return;
    const controller = new AbortController();
    running.current = controller;
    setConfirm(undefined);
    setRows([]);
    setTitle([labels[action], arg].filter(Boolean).join(' · '));
    for (const root of folders) {
      let row: Result;
      try {
        row = await execute(root, id, action, arg, controller.signal);
      } catch (error) {
        const message = error && typeof error === 'object' && 'message' in error ? error.message : error;
        row = { tone: 'danger', text: typeof message === 'string' && message ? message : '操作失败，请检查目录和插件状态后重试。' };
      }
      if (controller.signal.aborted) return;
      setRows(previous => [...previous, row]);
    }
    running.current = null;
    if (action === 'enable') void useAppStore.getState().refreshPlugins(true);
  }

  function button(action: Action, arg?: string) {
    return <Button key={action} type="button" size="sm" data-action={action}
      variant={action === 'query' || action === 'create' ? 'primary' : 'outline'}
      disabled={disabled || (arg !== undefined && (!arg || invalid))}
      onClick={() => action === 'create' || action === 'enable' ? setConfirm(action) : void run(action, arg)}>
      {labels[action]}
    </Button>;
  }

  return (
    <Card role="region" aria-label="批量操作" className="min-w-0 space-y-3 text-xs">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="mr-auto text-sm font-semibold">批量操作</h2>
        {isGraphEngine(id) && <div role="group" aria-label="图谱引擎" className="flex gap-1">
          {graphEngines.map(engine => <Button key={engine.id} size="sm" type="button" disabled={busy}
            variant={engine.id === id ? 'primary' : 'ghost'} aria-pressed={engine.id === id}
            onClick={() => {
              if (engine.id === id) return;
              setId(engine.id);
              setTitle('');
              setRows([]);
            }}>{engine.name}</Button>)}
        </div>}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {id !== 'git-safety' && button('doctor')}
        {actions.get(id)?.map(action => button(action))}
      </div>
      {isGraphEngine(id) && <p className="text-[var(--fg-muted)]">仅「批量启用」会更改插件开关。遇到冲突会跳过该仓库，保留原配置。</p>}
      {id === 'codegraph' && <div className="flex flex-wrap items-center gap-2">
        <Input aria-label="代码符号" placeholder="函数、类或组件名" maxLength={256} className="min-w-40 flex-1"
          disabled={busy} value={symbol} onChange={e => setSymbol(e.target.value)} />
        {queries.map(action => button(action, symbol.trim()))}
        {invalid && <span className="text-[var(--danger-fg)]">符号不能以 - 开头。</span>}
      </div>}
      {title && <div className="space-y-2">
        <div role="status" className="break-all font-medium tabular-nums">
          {title} · {busy ? '进行中' : '已完成'} {rows.length}/{folders.length}
          {Object.entries(tones).map(([tone, name]) => {
            const count = rows.filter(row => row.tone === tone).length;
            return count ? ` · ${name} ${count}` : null;
          })}
        </div>
        <ol aria-label="逐仓结果" className="max-h-[50vh] divide-y divide-[var(--border)] overflow-auto">
          {folders.map((root, i) => {
            const row = rows[i];
            return <li key={root} data-root={root} data-state={row?.tone ?? (i === rows.length ? 'running' : 'pending')}
              className="space-y-1 py-2">
              <div className="flex items-start gap-2">
                <Badge tone={row?.tone ?? 'neutral'}>{row ? tones[row.tone] : i === rows.length ? '执行中' : '等待中'}</Badge>
                <span className="break-all font-mono">{root}</span>
              </div>
              {row && <div className="max-h-44 overflow-auto whitespace-pre-wrap break-all leading-relaxed">{row.text}</div>}
            </li>;
          })}
        </ol>
      </div>}
      <Dialog open={!!confirm} onOpenChange={open => { if (!open) setConfirm(undefined); }}>
        <DialogContent>
          {confirm === 'enable' ? <>
            <DialogTitle>批量启用插件？</DialogTitle>
            <DialogDescription className="break-all">将在「{name}」的 {folders.length} 个目录中启用 {id}。已启用或存在冲突的目录会跳过。</DialogDescription>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setConfirm(undefined)}>取消</Button>
              <Button type="button" onClick={() => void run('enable')}>确认启用</Button>
            </DialogFooter>
          </> : <>
            <DialogTitle>为全部仓库创建快照？</DialogTitle>
            <DialogDescription className="break-all">将依次为「{name}」的 {folders.length} 个目录创建 Git 安全快照。快照只包含已跟踪文件，请单独备份未跟踪文件。</DialogDescription>
            <Input aria-label="快照标签" placeholder="快照标签（默认 workspace）" maxLength={32}
              value={label} onChange={e => setLabel(e.target.value)} />
            {/[^a-zA-Z0-9_-]/.test(label.trim()) && <p className="text-xs text-[var(--fg-muted)]">
              Git 引用中的标签将保存为 {label.trim().replace(/[^a-zA-Z0-9_-]/g, '-')}
            </p>}
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setConfirm(undefined)}>取消</Button>
              <Button type="button" onClick={() => void run('create', label.trim() || 'workspace')}>确认创建</Button>
            </DialogFooter>
          </>}
        </DialogContent>
      </Dialog>
    </Card>
  );
}
