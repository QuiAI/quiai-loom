import { Navigate, useSearchParams } from 'react-router-dom';
import { SourceWorkbench } from '@/pages/SourceWorkbench';
import { useAppStore } from '@/stores/useAppStore';
import type { SourceSection } from '@/lib/sourceSections';

export function LibraryHubPage({ section }: { section?: SourceSection }) {
  const [params] = useSearchParams();
  const root = useAppStore(state => state.projectRoot);
  if (!section) {
    const tab = params.get('tab');
    if (tab === 'feishu' || tab === 'lanhu') return <Navigate to={`/${tab}`} replace />;
    return <Navigate to="/library/api-doc" replace />;
  }
  return <SourceWorkbench key={`${root}:${section}`} section={section} />;
}
