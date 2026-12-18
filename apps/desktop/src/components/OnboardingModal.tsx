import { useState } from 'react';
import { Sparkles, X } from 'lucide-react';
import { toast } from 'sonner';
import { pluginsBridge } from '@/bridge/plugins';
import { Badge, Button } from '@/components/ui/primitives';
import { useAppStore } from '@/stores/useAppStore';

const ROLE_PRESETS = [
  {
    id: 'general-product',
    label: '通用办公 / 产品',
    desc: '聚焦飞书多维表格、飞书任务与蓝湖原型同步',
    plugins: ['quiteer-plugin-feishu-tables', 'lanhu-design'],
  },
  {
    id: 'qa-verify',
    label: '测试验收',
    desc: '飞书、蓝湖、Web/Electron 验收与端口雷达',
    plugins: ['quiteer-plugin-feishu-tables', 'lanhu-design', 'web-electron-verify', 'port-radar'],
  },
  {
    id: 'frontend',
    label: '前端开发',
    desc: '前端诊断、端口雷达、Git 安全、AI 接入、Context7、蓝湖、Sentry',
    plugins: [
      'frontend-diagnostics',
      'port-radar',
      'git-safety',
      'ai-harness',
      'context7',
      'lanhu-design',
      'sentry-observability',
    ],
  },
  {
    id: 'backend-fullstack',
    label: '后端 / 全栈',
    desc: '全栈诊断 + DBHub 数据库 + Graphify + Sentry 排障',
    plugins: [
      'frontend-diagnostics',
      'dbhub',
      'port-radar',
      'git-safety',
      'ai-harness',
      'context7',
      'graphify',
      'sentry-observability',
    ],
  },
  {
    id: 'client-cross',
    label: '跨端客户端',
    desc: 'Flutter/Dart + Web/Electron + 端口雷达 + Git 安全 + AI 接入',
    plugins: ['flutter-dart', 'web-electron-verify', 'port-radar', 'git-safety', 'ai-harness'],
  },
];

export function OnboardingModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { projectRoot, plugins, refreshPlugins } = useAppStore();
  const [selected, setSelected] = useState('frontend');
  const [applying, setApplying] = useState(false);

  if (!open) return null;

  const registered = new Set(plugins.status === 'ready' ? plugins.data.map((p) => p.id) : []);
  const preset = ROLE_PRESETS.find((r) => r.id === selected) ?? ROLE_PRESETS[0];

  const handleApply = async () => {
    if (!projectRoot) {
      toast.error('请先选择工作区');
      return;
    }
    setApplying(true);
    let ok = 0;
    try {
      for (const pid of preset.plugins) {
        if (registered.size > 0 && !registered.has(pid)) continue;
        await pluginsBridge.setEnabled(projectRoot, pid, true).catch(() => undefined);
        ok++;
      }
      await refreshPlugins();
      toast.success(`已按「${preset.label}」启用 ${ok} 个推荐插件`);
      onClose();
    } finally {
      setApplying(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4" onClick={onClose}>
      <div
        className="w-full max-w-lg space-y-3 rounded-lg border border-[var(--border)] bg-[var(--surface-elevated)] p-5 shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Sparkles className="h-4 w-4" />
            <h3 className="text-sm font-semibold">按角色一键装配插件</h3>
          </div>
          <Button variant="ghost" className="h-7 w-7 p-0" onClick={onClose}>
            <X className="h-4 w-4" />
          </Button>
        </div>

        <div className="space-y-2">
          {ROLE_PRESETS.map((r) => (
            <button
              key={r.id}
              type="button"
              onClick={() => setSelected(r.id)}
              className={`w-full rounded-md border p-3 text-left text-xs transition ${
                selected === r.id
                  ? 'border-[var(--fg)] bg-[var(--surface)]'
                  : 'border-[var(--border)] hover:border-[var(--fg-muted)]'
              }`}
            >
              <div className="flex items-center justify-between">
                <span className="font-semibold">{r.label}</span>
                <Badge tone="neutral">{r.plugins.length} 插件</Badge>
              </div>
              <p className="mt-1 text-[var(--fg-muted)]">{r.desc}</p>
            </button>
          ))}
        </div>

        <div className="flex justify-end gap-2 pt-1">
          <Button variant="outline" onClick={onClose} disabled={applying}>
            取消
          </Button>
          <Button variant="primary" onClick={() => void handleApply()} disabled={applying || !projectRoot}>
            {applying ? '装配中…' : '一键启用所选方案'}
          </Button>
        </div>
      </div>
    </div>
  );
}
