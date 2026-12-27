import { DirectoryScope } from '@/components/WorkspacePicker';
import { Navigate, useSearchParams } from 'react-router-dom';
import { SourceWorkbench } from '@/pages/SourceWorkbench';
import type { SourceSection } from '@/lib/sourceSections';

export function LibraryHubPage({ section }: { section?: SourceSection }) {
  const [params] = useSearchParams();
  if (!section) {
    const tab = params.get('tab');
    if (tab === 'feishu' || tab === 'lanhu') return <Navigate to={`/${tab}`} replace />;
    if (tab === 'mastergo' || tab === 'other') return <Navigate to={`/library/${tab}`} replace />;
    return <Navigate to="/library/api-doc" replace />;
  }
  return (
    <div className="flex h-full min-h-0 flex-col">
      <DirectoryScope area="sources" key={section} placeholder="未选择项目目录 · 当前仅管理全局资料源" plugin={section === 'lanhu' ? 'lanhu-design' : 'builtin-document'}>
        {(root, group) => <SourceWorkbench group={group} projectRoot={root} section={section} />}
      </DirectoryScope>
    </div>
  );
}
