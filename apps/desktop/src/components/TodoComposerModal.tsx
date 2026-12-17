import { useRef, useState } from 'react';
import { useEditor, EditorContent } from '@tiptap/react';
import Placeholder from '@tiptap/extension-placeholder';
import StarterKit from '@tiptap/starter-kit';
import TaskItem from '@tiptap/extension-task-item';
import TaskList from '@tiptap/extension-task-list';
import { X } from 'lucide-react';
import { Button } from '@/components/ui/primitives';

export type TodoDraft = { creationKey: string; title: string; note: string; contentHtml: string; priority: 'high' | 'normal' };

export function TodoComposerModal({
  open,
  onClose,
  onSubmit,
}: {
  open: boolean;
  onClose: () => void;
  onSubmit: (payload: TodoDraft) => Promise<void>;
}) {
  const [title, setTitle] = useState('');
  const [priority, setPriority] = useState<'high' | 'normal'>('normal');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string>();
  const pending = useRef<TodoDraft | undefined>(undefined);
  const savingRef = useRef(false);

  const editor = useEditor({
    extensions: [
      StarterKit,
      TaskList,
      TaskItem.configure({ nested: true }),
      Placeholder.configure({ placeholder: '补充详情、验收要点或 Checklist（可选）...' }),
    ],
    content: '',
  });

  if (!open) return null;

  const handleSave = async () => {
    if (savingRef.current) return;
    const cleanTitle = title.trim() || (editor?.getText().trim().split('\n')[0] ?? '');
    if (!cleanTitle) return;
    if (!pending.current) {
      pending.current = {
        creationKey: Array.from(crypto.getRandomValues(new Uint8Array(16)), b => b.toString(16).padStart(2, '0')).join(''),
        title: cleanTitle,
        note: editor?.getText().trim() ?? '',
        contentHtml: editor?.getHTML() ?? '',
        priority,
      };
      editor?.setEditable(false);
    }
    savingRef.current = true;
    setSaving(true);
    setError(undefined);
    try {
      await onSubmit(pending.current);
      pending.current = undefined;
      setTitle('');
      setPriority('normal');
      editor?.commands.clearContent();
      editor?.setEditable(true);
      onClose();
    } catch (err) {
      // Keep the exact payload and idempotency key when acknowledgement is uncertain.
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
      <div className="w-full max-w-lg rounded-lg border border-[var(--border)] bg-[var(--surface-elevated)] p-4 shadow-xl">
        <div className="mb-3 flex items-center justify-between">
          <h3 className="text-sm font-semibold">新建待办</h3>
          <Button variant="ghost" className="h-7 w-7 p-0" onClick={onClose} disabled={saving}>
            <X className="h-4 w-4" />
          </Button>
        </div>

        <div className="mb-2.5 flex gap-2">
          <input
            value={title}
            disabled={Boolean(pending.current)}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="待办标题..."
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

        <div className="rounded-md border border-[var(--border)] bg-[var(--bg)] p-3 text-xs">
          <EditorContent editor={editor} />
        </div>

        {error && <p role="alert" className="mt-2 text-xs text-[var(--danger-fg)]">{error} · 草稿已保留，可重试同一次提交。</p>}
        <div className="mt-3 flex justify-end gap-2">
          <Button variant="outline" onClick={onClose} disabled={saving}>取消</Button>
          <Button onClick={() => void handleSave()} disabled={saving}>
            {saving ? '保存中...' : '保存'}
          </Button>
        </div>
      </div>
    </div>
  );
}
