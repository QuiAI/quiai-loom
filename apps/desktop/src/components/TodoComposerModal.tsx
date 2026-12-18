import { useEffect, useRef, useState } from 'react';
import { X } from 'lucide-react';
import type { TodoAttachmentItem, TodoItem } from '@/bridge/types';
import { RichTextEditor, type RichImageAttachment } from '@/components/RichTextEditor';
import { Button } from '@/components/ui/primitives';

export type TodoDraft = {
  creationKey: string;
  id?: string;
  expectedRevision?: number;
  title: string;
  note: string;
  contentHtml: string;
  attachments?: RichImageAttachment[];
  keepAttachmentIds?: string[];
  priority: 'high' | 'normal';
};

export function TodoComposerModal({
  open,
  editingTodo = null,
  onClose,
  onSubmit,
}: {
  open: boolean;
  editingTodo?: TodoItem | null;
  onClose: () => void;
  onSubmit: (payload: TodoDraft) => Promise<void>;
}) {
  const [title, setTitle] = useState('');
  const [priority, setPriority] = useState<'high' | 'normal'>('normal');
  const [bodyHtml, setBodyHtml] = useState('');
  const [bodyText, setBodyText] = useState('');
  const [attachments, setAttachments] = useState<RichImageAttachment[]>([]);
  const [keptAttachments, setKeptAttachments] = useState<TodoAttachmentItem[]>([]);
  const [editorKey, setEditorKey] = useState(0);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string>();
  const pending = useRef<TodoDraft | undefined>(undefined);
  const savingRef = useRef(false);

  useEffect(() => {
    if (!open) return;
    pending.current = undefined;
    setError(undefined);
    if (editingTodo) {
      setTitle(editingTodo.title || '');
      setPriority(editingTodo.priority === 'high' ? 'high' : 'normal');
      const html = editingTodo.contentHtml || (editingTodo.note ? `<p>${editingTodo.note}</p>` : '');
      setBodyHtml(html);
      setBodyText(editingTodo.note || '');
      setKeptAttachments(editingTodo.attachments ?? []);
      setAttachments([]);
    } else {
      setTitle('');
      setPriority('normal');
      setBodyHtml('');
      setBodyText('');
      setKeptAttachments([]);
      setAttachments([]);
    }
    setEditorKey((k) => k + 1);
  }, [open, editingTodo]);

  if (!open) return null;

  const handleSave = async () => {
    if (savingRef.current) return;
    const cleanTitle =
      title.trim() ||
      bodyText.split('\n')[0]?.trim() ||
      (attachments.length + keptAttachments.length > 0
        ? `图片待办 (${attachments.length + keptAttachments.length} 张)`
        : '');
    if (!cleanTitle) return;

    if (!pending.current) {
      pending.current = {
        creationKey: Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) =>
          b.toString(16).padStart(2, '0'),
        ).join(''),
        id: editingTodo?.id,
        expectedRevision: editingTodo?.revision,
        title: cleanTitle,
        note: bodyText,
        contentHtml: bodyHtml,
        attachments: attachments.length > 0 ? attachments : undefined,
        keepAttachmentIds: editingTodo ? keptAttachments.map((a) => a.id) : undefined,
        priority,
      };
    }

    savingRef.current = true;
    setSaving(true);
    setError(undefined);
    try {
      await onSubmit(pending.current);
      pending.current = undefined;
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
      <div className="w-full max-w-2xl rounded-lg border border-[var(--border)] bg-[var(--surface-elevated)] p-4 shadow-xl">
        <div className="mb-3 flex items-center justify-between">
          <h3 className="text-sm font-semibold">
            {editingTodo ? '编辑待办（支持文字与图片）' : '新建待办（支持文字与图片）'}
          </h3>
          <Button variant="ghost" className="h-7 w-7 p-0" onClick={onClose} disabled={saving}>
            <X className="h-4 w-4" />
          </Button>
        </div>

        <div className="mb-2.5 flex gap-2">
          <input
            value={title}
            disabled={Boolean(pending.current)}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="待办标题（留空将自动取正文首行）…"
            className="h-8 flex-1 rounded-md border border-[var(--border)] bg-[var(--bg)] px-2.5 text-xs outline-none focus:border-[var(--fg-muted)]"
          />
          <select
            value={priority}
            disabled={Boolean(pending.current)}
            onChange={(e) => setPriority(e.target.value === 'high' ? 'high' : 'normal')}
            className="h-8 rounded-md border border-[var(--border)] bg-[var(--bg)] px-2 text-xs outline-none"
          >
            <option value="high">高优先级</option>
            <option value="normal">普通优先级</option>
          </select>
        </div>

        <RichTextEditor
          key={editorKey}
          initialHtml={bodyHtml}
          disabled={Boolean(pending.current)}
          attachments={attachments}
          onAttachmentsChange={setAttachments}
          onChange={({ html, text }) => {
            setBodyHtml(html);
            setBodyText(text);
          }}
        />

        {keptAttachments.length > 0 && (
          <div className="mt-2.5 space-y-1">
            <div className="text-[11px] text-[var(--fg-muted)]">已有附件图片（点 × 移除）</div>
            <div className="flex flex-wrap gap-2">
              {keptAttachments.map((att) => (
                <div
                  key={att.id}
                  className="relative h-14 w-14 overflow-hidden rounded border border-[var(--border)] bg-[var(--surface)]"
                >
                  {att.previewUrl ? (
                    <img src={att.previewUrl} alt={att.name ?? '附件'} className="h-full w-full object-cover" />
                  ) : (
                    <span className="flex h-full items-center justify-center p-1 text-[10px] text-[var(--fg-muted)]">
                      {att.name ?? '图'}
                    </span>
                  )}
                  <button
                    type="button"
                    onClick={() => setKeptAttachments((prev) => prev.filter((a) => a.id !== att.id))}
                    className="absolute right-0.5 top-0.5 rounded bg-black/70 p-0.5 text-white"
                    title="移除已有附件"
                  >
                    <X className="h-3 w-3" />
                  </button>
                </div>
              ))}
            </div>
          </div>
        )}

        {error && (
          <p role="alert" className="mt-2 text-xs text-[var(--danger-fg)]">
            {error} · 草稿已保留，可重试同一次提交。
          </p>
        )}

        <div className="mt-3 flex justify-end gap-2">
          <Button variant="outline" onClick={onClose} disabled={saving}>
            取消
          </Button>
          <Button onClick={() => void handleSave()} disabled={saving}>
            {saving ? '保存中...' : editingTodo ? '保存修改' : '保存'}
          </Button>
        </div>
      </div>
    </div>
  );
}
