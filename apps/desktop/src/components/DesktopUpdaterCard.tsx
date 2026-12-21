import { useEffect } from 'react';
import { Download, RefreshCw, RotateCw } from 'lucide-react';
import { Badge, Button, Card } from '@/components/ui/primitives';
import { useDesktopUpdateStore } from '@/stores/desktopUpdate';

const fmtMb = (bytes: number) => `${(bytes / (1024 * 1024)).toFixed(1)} MB`;

export function DesktopUpdaterCard() {
  const phase = useDesktopUpdateStore((state) => state.phase);
  const release = useDesktopUpdateStore((state) => state.release);
  const error = useDesktopUpdateStore((state) => state.error);
  const received = useDesktopUpdateStore((state) => state.received);
  const total = useDesktopUpdateStore((state) => state.total);
  const check = useDesktopUpdateStore((state) => state.check);
  const download = useDesktopUpdateStore((state) => state.download);
  const install = useDesktopUpdateStore((state) => state.install);

  useEffect(() => {
    // The startup auto-update usually runs first; only fall back when nothing started yet.
    if (useDesktopUpdateStore.getState().phase === 'idle' && !useDesktopUpdateStore.getState().started) {
      void check();
    }
  }, [check]);

  const busy = phase === 'checking' || phase === 'downloading' || phase === 'installing';
  const pct = total > 0 ? Math.min(100, Math.round((received / total) * 100)) : 0;

  return (
    <Card className="space-y-3 p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className="text-sm font-semibold">QuiAI Loom 软件更新</span>
          {release?.current && <Badge tone="neutral">当前 v{release.current}</Badge>}
          {phase === 'available' && release?.version && <Badge tone="warning">新版本 v{release.version}</Badge>}
          {phase === 'ready' && <Badge tone="success">已就绪</Badge>}
        </div>
        <div className="flex items-center gap-2">
          <Button variant="outline" size="sm" disabled={busy} onClick={() => void check()}>
            <RefreshCw className={`h-3.5 w-3.5 ${phase === 'checking' ? 'animate-spin' : ''}`} />
            检查更新
          </Button>
          {phase === 'available' && (
            <Button variant="primary" size="sm" onClick={() => void download()}>
              <Download className="h-3.5 w-3.5" />
              下载更新
            </Button>
          )}
          {phase === 'ready' && (
            <Button variant="primary" size="sm" onClick={() => void install()}>
              <RotateCw className="h-3.5 w-3.5" />
              重启更新
            </Button>
          )}
        </div>
      </div>

      <div className="text-xs text-[var(--fg-muted)]">
        {phase === 'idle' && '启动时会自动检查新版本并在后台下载，就绪后提示重启更新。'}
        {phase === 'checking' && '正在检查正式发布版本…'}
        {phase === 'current' && '当前已是最新版本。'}
        {phase === 'unconfigured' && '当前构建未启用签名更新通道，可从 GitHub Releases 下载安装包。'}
        {phase === 'failed' && `检查更新失败：${error || '网络或通道不可用'}`}
        {phase === 'available' && (error ? `下载或校验失败：${error}` : release?.notes || '发现新版本，下载期间可继续工作。')}
        {phase === 'downloading' && (
          <div className="space-y-1.5">
            <div>
              正在下载更新包：{fmtMb(received)}
              {total > 0 ? ` / ${fmtMb(total)} (${pct}%)` : ''}
            </div>
            <div className="h-1.5 w-full overflow-hidden rounded bg-[var(--surface)]">
              <div className="h-full bg-[var(--fg)] transition-all" style={{ width: `${pct}%` }} />
            </div>
          </div>
        )}
        {phase === 'ready' && '更新包已下载并通过签名校验，保存当前编辑后点击「重启更新」。'}
        {phase === 'installing' && '正在安装并重启…'}
      </div>
    </Card>
  );
}
