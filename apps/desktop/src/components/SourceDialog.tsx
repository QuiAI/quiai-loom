import { useRef, useState } from 'react';
import { X } from 'lucide-react';
import { Button } from '@/components/ui/primitives';

export type SourceDraft = { alias: string; kind: 'lanhu' | 'api-doc' | 'scenario'; url: string; purpose?: string };

export function SourceDialog({
  open,
  onClose,
  onSave,
}: {
  open: boolean;
  onClose: () => void;
  onSave: (source: SourceDraft) => Promise<void>;
}) {
  const [alias, setAlias] = useState('');
  const [kind, setKind] = useState<SourceDraft['kind']>('lanhu');
  const [url, setUrl] = useState('');
  const [purpose, setPurpose] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string>();
  const inFlight = useRef(false);

  if (!open) return null;

  const handleSubmit = async () => {
    if (inFlight.current || !alias.trim() || !url.trim()) return;
    inFlight.current = true;
    setSaving(true);
    setError(undefined);
    try {
      await onSave({
        alias: alias.trim(),
        kind,
        url: url.trim(),
        purpose: purpose.trim() || undefined,
      });
      setAlias('');
      setUrl('');
      setPurpose('');
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      inFlight.current = false;
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
      <div className="w-full max-w-md rounded-lg border border-[var(--border)] bg-[var(--surface-elevated)] p-4 shadow-xl">
        <div className="mb-3 flex items-center justify-between">
          <h3 className="text-sm font-semibold">登记资料源</h3>
          <Button variant="ghost" className="h-7 w-7 p-0" onClick={onClose} disabled={saving}>
            <X className="h-4 w-4" />
          </Button>
        </div>
        <div className="flex flex-col gap-2.5 text-xs">
          <select
            disabled={saving}
            value={kind}
            onChange={(e) => setKind(e.target.value as SourceDraft['kind'])}
            className="h-8 rounded-md border border-[var(--border)] bg-[var(--bg)] px-2 outline-none"
          >
            <option value="lanhu">蓝湖设计稿 (lanhu)</option>
            <option value="api-doc">接口文档 (api-doc)</option>
            <option value="scenario">场景资料 (scenario)</option>
          </select>
          <input
            disabled={saving}
            value={alias}
            onChange={(e) => setAlias(e.target.value)}
            placeholder="别名（如 oa-design）"
            className="h-8 rounded-md border border-[var(--border)] bg-[var(--bg)] px-2.5 outline-none"
          />
          <input
            disabled={saving}
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            placeholder="https://..."
            className="h-8 rounded-md border border-[var(--border)] bg-[var(--bg)] px-2.5 outline-none"
          />
          <input
            disabled={saving}
            value={purpose}
            onChange={(e) => setPurpose(e.target.value)}
            placeholder="用途说明（可选）"
            className="h-8 rounded-md border border-[var(--border)] bg-[var(--bg)] px-2.5 outline-none"
          />
        </div>
        {error && <p role="alert" className="mt-2 text-xs text-[var(--danger-fg)]">{error}</p>}
        <div className="mt-4 flex justify-end gap-2">
          <Button variant="outline" onClick={onClose} disabled={saving}>取消</Button>
          <Button onClick={() => void handleSubmit()} disabled={saving}>
            {saving ? '保存中...' : '保存'}
          </Button>
        </div>
      </div>
    </div>
  );
}
