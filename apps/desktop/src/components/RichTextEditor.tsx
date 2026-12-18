import { useEffect, useRef, useState } from 'react';
import { EditorContent, useEditor } from '@tiptap/react';
import Image from '@tiptap/extension-image';
import Placeholder from '@tiptap/extension-placeholder';
import StarterKit from '@tiptap/starter-kit';
import TaskItem from '@tiptap/extension-task-item';
import TaskList from '@tiptap/extension-task-list';
import { Bold, CheckSquare, Code, ImagePlus, Italic, List, X } from 'lucide-react';
import { toast } from 'sonner';

export interface RichImageAttachment {
  name: string;
  mimeType: string;
  dataBase64: string;
}

const MAX_IMAGE_BYTES = 8 * 1024 * 1024;

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error(`读取图片失败：${file.name}`));
    reader.readAsDataURL(file);
  });
}

export function RichTextEditor({
  initialHtml = '',
  placeholder = '输入文字，支持 Ctrl+V 直接粘贴截图、拖拽或点击按钮插图…',
  disabled = false,
  attachments,
  onAttachmentsChange,
  onChange,
}: {
  initialHtml?: string;
  placeholder?: string;
  disabled?: boolean;
  attachments: RichImageAttachment[];
  onAttachmentsChange: (next: RichImageAttachment[]) => void;
  onChange: (value: { html: string; text: string }) => void;
}) {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [previewSrc, setPreviewSrc] = useState<string | null>(null);

  useEffect(() => {
    if (!previewSrc) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        setPreviewSrc(null);
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [previewSrc]);
  const attachmentsRef = useRef(attachments);
  attachmentsRef.current = attachments;

  const insertImageFiles = async (fileList: File[], insertIntoEditor: (src: string, alt: string) => void) => {
    const imgs = fileList.filter((f) => f.type.startsWith('image/'));
    if (imgs.length === 0) return;

    const added: RichImageAttachment[] = [];
    for (const file of imgs) {
      if (file.size > MAX_IMAGE_BYTES) {
        toast.error(`图片「${file.name}」超过 8MB 限制`);
        continue;
      }
      try {
        const dataUrl = await readFileAsDataUrl(file);
        if (!dataUrl) continue;
        const name = file.name || `paste-${Date.now()}.png`;
        insertIntoEditor(dataUrl, name);
        added.push({ name, mimeType: file.type || 'image/png', dataBase64: dataUrl });
      } catch (err) {
        toast.error(err instanceof Error ? err.message : String(err));
      }
    }
    if (added.length > 0) {
      onAttachmentsChange([...attachmentsRef.current, ...added]);
    }
  };

  const editor = useEditor({
    editable: !disabled,
    extensions: [
      StarterKit,
      TaskList,
      TaskItem.configure({ nested: true }),
      Image.configure({ inline: false, allowBase64: true }),
      Placeholder.configure({ placeholder }),
    ],
    content: initialHtml,
    onUpdate: ({ editor: ed }) => {
      onChange({ html: ed.getHTML(), text: ed.getText().trim() });
    },
    editorProps: {
      handlePaste: (_view, event) => {
        const items = Array.from(event.clipboardData?.items ?? []);
        const files = items
          .filter((i) => i.type.startsWith('image/'))
          .map((i) => i.getAsFile())
          .filter((f): f is File => Boolean(f));
        if (files.length === 0) return false;
        event.preventDefault();
        void insertImageFiles(files, (src, alt) => {
          editor?.chain().focus().setImage({ src, alt }).run();
        });
        return true;
      },
      handleDrop: (_view, event) => {
        const files = Array.from(event.dataTransfer?.files ?? []).filter((f) => f.type.startsWith('image/'));
        if (files.length === 0) return false;
        event.preventDefault();
        void insertImageFiles(files, (src, alt) => {
          editor?.chain().focus().setImage({ src, alt }).run();
        });
        return true;
      },
    },
  });

  const handleFilePick = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files ?? []);
    e.target.value = '';
    if (files.length === 0) return;
    await insertImageFiles(files, (src, alt) => {
      editor?.chain().focus().setImage({ src, alt }).run();
    });
  };

  const removeAttachment = (index: number) => {
    const target = attachments[index];
    const next = attachments.filter((_, i) => i !== index);
    onAttachmentsChange(next);
    if (target && editor) {
      const html = editor.getHTML();
      if (html.includes(target.dataBase64)) {
        const cleaned = html.replace(
          new RegExp(`<img[^>]*src="${target.dataBase64.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}"[^>]*>`, 'g'),
          '',
        );
        editor.commands.setContent(cleaned, false);
        onChange({ html: editor.getHTML(), text: editor.getText().trim() });
      }
    }
  };

  const toolBtn = (active: boolean) =>
    `inline-flex h-7 items-center gap-1 rounded px-2 text-xs transition-colors ${
      active
        ? 'bg-[var(--accent)] text-[var(--accent-fg)]'
        : 'text-[var(--fg-muted)] hover:bg-[var(--surface)] hover:text-[var(--fg)]'
    }`;

  return (
    <div className="space-y-2">
      <div className="overflow-hidden rounded-md border border-[var(--border)] bg-[var(--bg)]">
        <div className="flex flex-wrap items-center gap-1 border-b border-[var(--border)] bg-[var(--surface)] px-2 py-1.5">
          <button
            type="button"
            disabled={disabled}
            className={toolBtn(Boolean(editor?.isActive('bold')))}
            onClick={() => editor?.chain().focus().toggleBold().run()}
            title="加粗"
          >
            <Bold className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            disabled={disabled}
            className={toolBtn(Boolean(editor?.isActive('italic')))}
            onClick={() => editor?.chain().focus().toggleItalic().run()}
            title="斜体"
          >
            <Italic className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            disabled={disabled}
            className={toolBtn(Boolean(editor?.isActive('bulletList')))}
            onClick={() => editor?.chain().focus().toggleBulletList().run()}
            title="无序列表"
          >
            <List className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            disabled={disabled}
            className={toolBtn(Boolean(editor?.isActive('taskList')))}
            onClick={() => editor?.chain().focus().toggleTaskList().run()}
            title="任务勾选"
          >
            <CheckSquare className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            disabled={disabled}
            className={toolBtn(Boolean(editor?.isActive('codeBlock')))}
            onClick={() => editor?.chain().focus().toggleCodeBlock().run()}
            title="代码块"
          >
            <Code className="h-3.5 w-3.5" />
          </button>
          <div className="mx-1 h-4 w-px bg-[var(--border)]" />
          <button
            type="button"
            disabled={disabled}
            className={toolBtn(false)}
            onClick={() => fileInputRef.current?.click()}
            title="上传/插入图片（也支持 Ctrl+V 粘贴或拖拽）"
          >
            <ImagePlus className="h-3.5 w-3.5" />
            <span>插图</span>
          </button>
          <input
            ref={fileInputRef}
            type="file"
            accept="image/*"
            multiple
            className="hidden"
            onChange={(e) => void handleFilePick(e)}
          />
          <span className="ml-auto text-[11px] text-[var(--fg-muted)]">支持 Ctrl+V 贴图 / 拖拽传图</span>
        </div>

        <div className="max-h-72 overflow-auto p-3 text-xs leading-relaxed">
          <EditorContent editor={editor} />
        </div>
      </div>

      {attachments.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {attachments.map((att, idx) => (
            <div
              key={`${att.name}-${idx}`}
              className="group relative h-14 w-14 overflow-hidden rounded border border-[var(--border)] bg-[var(--surface)]"
            >
              <img
                src={att.dataBase64}
                alt={att.name}
                className="h-full w-full cursor-zoom-in object-cover"
                onClick={() => setPreviewSrc(att.dataBase64)}
              />
              {!disabled && (
                <button
                  type="button"
                  onClick={() => removeAttachment(idx)}
                  className="absolute right-0.5 top-0.5 rounded bg-black/70 p-0.5 text-white opacity-80 hover:opacity-100"
                  title="移除图片"
                >
                  <X className="h-3 w-3" />
                </button>
              )}
            </div>
          ))}
        </div>
      )}

      {previewSrc && (
        <div
          className="fixed inset-0 z-[60] flex items-center justify-center bg-black/75 p-6"
          onClick={() => setPreviewSrc(null)}
        >
          <img src={previewSrc} alt="图片预览" className="max-h-[85vh] max-w-[90vw] rounded-lg shadow-2xl" />
        </div>
      )}
    </div>
  );
}
