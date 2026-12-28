import { useEffect, useState } from 'react';
import { useParams, useRouter } from '@/lib/router';
import { useProjectPermissions } from '@/app/weldflow/contexts/project-permission-context';
import { PaginatedDocEditor } from '@/components/paginated-doc-editor/paginated-doc-editor';
import { ErrorState } from '@weldsuite/ui/components/error-banner';
import { useI18n } from '@/lib/i18n/provider';
import { useHtmlDoc } from '@/lib/documents/use-html-doc';
import { documentsApi } from '@/app/weldflow/lib/api-client';
import { DocumentTitleBar } from '../document-title-bar';
import { useOptionalBreadcrumbs } from '@/contexts/breadcrumb-context';
import { FlowProjectDocumentSkeleton } from '@/app/weldflow/project/[projectId]/skeletons';

export default function DocumentEditorPage() {
  const params = useParams();
  const router = useRouter();
  const projectId = params.projectId as string;
  const fileId = params.fileId as string;
  const { canWrite } = useProjectPermissions();
  const { t } = useI18n();
  const { html, loadFailed, retry, save, status } = useHtmlDoc(fileId);
  const [name, setName] = useState('');

  useEffect(() => {
    let cancelled = false;
    void documentsApi.listDocuments(projectId).then((res) => {
      if (cancelled || !res.success || !res.data) return;
      const match = res.data.find((d) => d.id === fileId);
      if (match) setName(match.name);
    });
    return () => {
      cancelled = true;
    };
  }, [projectId, fileId]);
  // The project header shows the document's name for the file id in the path.
  useOptionalBreadcrumbs(name ? [{ label: name }] : []);

  if (html === null && !loadFailed) return <FlowProjectDocumentSkeleton />;

  return (
    <div className="flex h-full min-h-0 flex-col">
      <DocumentTitleBar
        projectId={projectId}
        fileId={fileId}
        name={name}
        status={status}
        onBack={() => router.push(`/weldflow/project/${projectId}/documents`)}
      />
      <div className="min-h-0 flex-1">
        {html === null ? (
          <div className="p-6">
            <ErrorState message={t.welddrive.documentLoadFailed} onRetry={retry} className="mx-auto max-w-lg" />
          </div>
        ) : (
          <PaginatedDocEditor initialHtml={html} editable={canWrite} onChange={save} />
        )}
      </div>
    </div>
  );
}
