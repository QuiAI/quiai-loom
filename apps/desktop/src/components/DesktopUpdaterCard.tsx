import { useCallback, useEffect, useState } from 'react';
import { Download, RefreshCw, RotateCw } from 'lucide-react';
import { toast } from 'sonner';
import { opsBridge, type DesktopReleaseInfo } from '@/bridge/ops';
import { Badge, Button, Card } from '@/components/ui/primitives';

type Phase = 'idle' | 'checking' | 'current' | 'unconfigured' | 'available' | 'downloading' | 'ready' | 'installing' | 'failed';

const fmtMb = (bytes: number) => `${(bytes / (1024 * 1024)).toFixed(1)} MB`;

export function DesktopUpdaterCard() {
  const [phase, setPhase] = useState<Phase>('idle');
  const [release, setRelease] = useState<DesktopReleaseInfo | null>(null);
  const [error, setError] = useState('');
  const [received, setReceived] = useState(0);
  const [total, setTotal] = useState(0);

  const check = useCallback(async () => {
    setPhase('checking');
    setError('');
    try {
      const info = await opsBridge.checkDesktopUpdate();
      setRelease(info);
      setPhase(info.status);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setPhase('failed');
    }
  }, []);

  useEffect(() => {
    void check();
  }, [check]);

  const handleDownload = async () => {
    if (!release?.version) return;
    setPhase('downloading');
    setError('');
    setReceived(0);
    setTotal(0);
    try {
      await opsBridge.downloadDesktopUpdate(release.version, (p) => {
        setReceived(p.received);
        setTotal(p.total ?? 0);
      });
      setPhase('ready');
      toast.success(`版本 ${release.version} 已下载并通过签名校验`);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setPhase('available');
    }
  };

  const handleInstall = async () => {
    if (!release?.version) return;
    setPhase('installing');
    try {
      await opsBridge.restartDesktopUpdate(release.version);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setPhase('ready');
    }
  };

  const pct = total > 0 ? Math.min(100, Math.round((received / total) * 100)) : 0;

  return (
    <Card className="space-y-3 p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className="text-sm font-semibold">Quiteer Loom 软件更新</span>
          {release?.current && <Badge tone="neutral">当前 v{release.current}</Badge>}
          {phase === 'available' && release?.version && <Badge tone="warning">新版本 v{release.version}</Badge>}
          {phase === 'ready' && <Badge tone="success">已就绪</Badge>}
        </div>
        <div className="flex items-center gap-2">
          <Button
            variant="outline"
            size="sm"
            disabled={phase === 'checking' || phase === 'downloading' || phase === 'installing'}
            onClick={() => void check()}
          >
            <RefreshCw className={`h-3.5 w-3.5 ${phase === 'checking' ? 'animate-spin' : ''}`} />
            检查更新
          </Button>
          {phase === 'available' && (
            <Button variant="primary" size="sm" onClick={() => void handleDownload()}>
              <Download className="h-3.5 w-3.5" />
              下载更新
            </Button>
          )}
          {phase === 'ready' && (
            <Button variant="primary" size="sm" onClick={() => void handleInstall()}>
              <RotateCw className="h-3.5 w-3.5" />
              重启更新
            </Button>
          )}
        </div>
      </div>

      <div className="text-xs text-[var(--fg-muted)]">
        {phase === 'checking' && '正在检查正式发布版本…'}
        {phase === 'current' && '当前已是最新版本。'}
        {phase === 'unconfigured' && '当前构建未启用签名更新通道，可从 GitHub Releases 下载安装包。'}
        {phase === 'failed' && `检查更新失败：${error || '网络或通道不可用'}`}
        {phase === 'available' && (release?.notes || '发现新版本，下载期间可继续工作。')}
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
