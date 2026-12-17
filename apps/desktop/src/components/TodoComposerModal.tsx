import { useEditor, EditorContent } from '@tiptap/react';
import Placeholder from '@tiptap/extension-placeholder';
import StarterKit from '@tiptap/starter-kit';
import TaskItem from '@tiptap/extension-task-item';
import TaskList from '@tiptap/extension-task-list';
import { X } from 'lucide-react';
import { Button } from '@/components/ui/primitives';

export function TodoComposerModal({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  const editor = useEditor({
    extensions: [
      StarterKit,
      TaskList,
      TaskItem.configure({ nested: true }),
      Placeholder.configure({ placeholder: '输入待办内容或验收要点...' }),
    ],
    content: '',
  });

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
      <div className="w-full max-w-lg rounded-lg border border-[var(--border)] bg-[var(--surface-elevated)] p-4 shadow-xl">
        <div className="mb-3 flex items-center justify-between">
          <h3 className="text-sm font-semibold">待办编辑器预览</h3>
          <Button variant="ghost" className="h-7 w-7 p-0" onClick={onClose}>
            <X className="h-4 w-4" />
          </Button>
        </div>
        <div className="rounded-md border border-[var(--border)] bg-[var(--bg)] p-3 text-xs">
          <EditorContent editor={editor} />
        </div>
        <p className="mt-2 text-xs text-[var(--fg-muted)]">仅预览，不会保存到待办队列。切换页面后不保留。</p>
        <div className="mt-3 flex justify-end gap-2">
          <Button variant="outline" onClick={onClose}>关闭</Button>
        </div>
      </div>
    </div>
  );
}
