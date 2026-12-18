import { useState } from 'react';
import { useParams } from 'react-router-dom';
import { toast } from 'sonner';
import { pluginsBridge } from '@/bridge/plugins';
import { Badge, Button, Card, StateBanner } from '@/components/ui/primitives';
import { DatabasePage } from '@/pages/DatabasePage';
import { FeishuPage } from '@/pages/FeishuPage';
import { SentryPage } from '@/pages/SentryPage';
import { PluginIcon } from '@/components/PluginIcon';
import { useAppStore } from '@/stores/useAppStore';

export function PluginDetailPage() {
  const { id = '' } = useParams();
  const { plugins, projectRoot, refreshPlugins } = useAppStore();
  const [output, setOutput] = useState<string>('');
  const [busy, setBusy] = useState(false);

  if (id === 'sentry-observability') return <SentryPage />;
  if (id === 'dbhub') return <DatabasePage />;
  if (id.includes('feishu')) return <FeishuPage />;

  const item = plugins.status === 'ready' ? plugins.data.find((p) => p.id === id) : undefined;
  const isPilot = id === 'quiteer-pilot';

  const runOp = async (label: string, fn: () => Promise<unknown>) => {
    setBusy(true);
    try {
      const res = await fn();
      setOutput(typeof res === 'string' ? res : JSON.stringify(res, null, 2));
      toast.success(`${label}完成`);
      await refreshPlugins();
    } catch (err) {
      toast.error(`${label}失败：${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mx-auto flex max-w-5xl flex-col gap-4">
      <div className="flex items-center justify-between">
        <div>
          <div className="flex items-center gap-2.5"><PluginIcon pluginId={id} /><h1 className="text-lg font-semibold">
            {isPilot ? 'Quiteer Pilot (qpilot)' : (item?.name ?? id)}
          </h1></div>
          <p className="text-xs text-[var(--fg-muted)]">{item?.description ?? id}</p>
        </div>
        <div className="flex items-center gap-2">
          <Badge>{isPilot ? 'v0.4.0+' : (item?.version ?? 'plugin')}</Badge>
          {item && (
            <Button
              variant="outline"
              disabled={busy}
              onClick={() =>
                void runOp(item.enabled ? '停用插件' : '启用插件', () =>
                  pluginsBridge.setEnabled(projectRoot, id, !item.enabled),
                )
              }
            >
              {item.enabled ? '停用' : '启用'}
            </Button>
          )}
        </div>
      </div>

      {isPilot ? (
        <Card className="flex flex-col gap-2 text-xs text-[var(--fg-muted)]">
          <p>外部单二进制 CDP 验收引擎，通过标准 CLI JSON / NDJSON 协议零侵入接入 Loom（#260）：</p>
          <pre className="rounded bg-[var(--bg)] p-3 font-mono text-[11px] text-[var(--fg)]">
{`qpilot doctor --json
qpilot upgrade --with-skill --json
qpilot events   # 订阅 qpilot.event.v1 实时验收事件流`}
          </pre>
        </Card>
      ) : (
        <>
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" disabled={busy} onClick={() => void runOp('自检', () => pluginsBridge.doctor(projectRoot, id))}>
              Doctor 自检
            </Button>
            <Button variant="outline" disabled={busy} onClick={() => void runOp('读取配置', () => pluginsBridge.configGet(projectRoot, id))}>
              查看配置
            </Button>
            <Button variant="outline" disabled={busy} onClick={() => void runOp('读取日志', () => pluginsBridge.logs(projectRoot, id))}>
              查看日志
            </Button>
            <Button variant="outline" disabled={busy} onClick={() => void runOp('重启', () => pluginsBridge.restart(projectRoot, id))}>
              重启插件
            </Button>
            <Button variant="outline" disabled={busy} onClick={() => void runOp('恢复', () => pluginsBridge.recover(projectRoot, id))}>
              熔断恢复
            </Button>
            <Button variant="outline" disabled={busy} onClick={() => void runOp('清理缓存', () => pluginsBridge.clearCache(projectRoot, id))}>
              清理缓存
            </Button>
          </div>
          {output ? (
            <Card>
              <pre className="max-h-96 overflow-auto rounded bg-[var(--bg)] p-3 text-[11px] text-[var(--fg-muted)]">
                {output}
              </pre>
            </Card>
          ) : (
            <StateBanner kind="empty" message="点击上方按钮执行插件自检、查看配置或实时日志" />
          )}
        </>
      )}
    </div>
  );
}
