import { useEffect, useRef, useState } from 'react';
import { X } from 'lucide-react';
import type { TodoAttachmentItem, TodoItem } from '@/bridge/types';
import { RichTextEditor, type RichImageAttachment } from '@/components/RichTextEditor';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';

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
    <Dialog open={open} onOpenChange={(next) => !next && !saving && onClose()}>
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <DialogTitle>{editingTodo ? '编辑待办（支持文字与图片）' : '新建待办（支持文字与图片）'}</DialogTitle>
        </DialogHeader>

        <div className="flex gap-2">
          <Input
            value={title}
            disabled={Boolean(pending.current)}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="待办标题（留空将自动取正文首行）…"
            className="flex-1"
          />
          <Select
            value={priority}
            disabled={Boolean(pending.current)}
            onValueChange={(v) => setPriority(v === 'high' ? 'high' : 'normal')}
          >
            <SelectTrigger className="w-28">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="high">高优先级</SelectItem>
              <SelectItem value="normal">普通优先级</SelectItem>
            </SelectContent>
          </Select>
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
          <div className="space-y-1">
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
          <p role="alert" className="text-xs text-[var(--danger-fg)]">
            {error} · 草稿已保留，可重试同一次提交。
          </p>
        )}

        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={saving}>
            取消
          </Button>
          <Button onClick={() => void handleSave()} disabled={saving}>
            {saving ? '保存中...' : editingTodo ? '保存修改' : '保存'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
