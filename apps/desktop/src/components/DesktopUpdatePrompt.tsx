import { useEffect } from 'react';
import { RotateCw, Sparkles } from 'lucide-react';
import { Button } from '@/components/ui/primitives';
import { useDesktopUpdateStore } from '@/stores/desktopUpdate';

/**
 * Silent update flow: checks once per app session, downloads a newer release in the
 * background, and then offers a single "重启更新" action. Declining keeps the verified
 * package cached so the next launch offers it again immediately.
 */
export function DesktopUpdatePrompt() {
  const phase = useDesktopUpdateStore((state) => state.phase);
  const release = useDesktopUpdateStore((state) => state.release);
  const error = useDesktopUpdateStore((state) => state.error);
  const dismissedVersion = useDesktopUpdateStore((state) => state.dismissedVersion);
  const dismiss = useDesktopUpdateStore((state) => state.dismiss);
  const install = useDesktopUpdateStore((state) => state.install);

  useEffect(() => {
    void useDesktopUpdateStore.getState().autoUpdate();
  }, []);

  if (phase !== 'ready' || !release?.version || dismissedVersion === release.version) return null;

  return (
    <div
      role="status"
      className="mb-4 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--border)] bg-[var(--surface-elevated)] px-3 py-2 text-xs"
    >
      <div className="flex min-w-0 items-center gap-2">
        <Sparkles className="h-3.5 w-3.5 shrink-0 text-[var(--neon)]" />
        <span className="truncate">
          新版本 <strong className="font-medium">v{release.version}</strong> 已下载并通过签名校验，重启后生效。
        </span>
        {error && <span className="text-[var(--danger-fg)]">（{error}）</span>}
      </div>
      <div className="flex shrink-0 items-center gap-2">
        <Button variant="ghost" size="sm" onClick={() => dismiss()}>稍后</Button>
        <Button variant="primary" size="sm" onClick={() => void install()}>
          <RotateCw className="h-3.5 w-3.5" />
          重启更新
        </Button>
      </div>
    </div>
  );
}
