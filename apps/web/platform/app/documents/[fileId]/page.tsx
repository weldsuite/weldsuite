import { useParams } from '@/lib/router';
import { useRouter } from '@tanstack/react-router';
import { Button } from '@weldsuite/ui/components/button';
import { ErrorState } from '@weldsuite/ui/components/error-banner';
import { ArrowLeft } from 'lucide-react';
import { PaginatedDocEditor } from '@/components/paginated-doc-editor/paginated-doc-editor';
import { useHtmlDoc } from '@/lib/documents/use-html-doc';
import { getTranslations } from '@/lib/i18n';
import { FullScreenDocumentSkeleton } from '../skeletons';

/**
 * Shared full-screen document editor — focus-mode surface reachable from any
 * inline editor's "expand" affordance and from Weld Drive. Standalone
 * paginated (A4) contenteditable; keyed by the backing file id.
 */
export default function FullScreenDocumentPage() {
  const params = useParams();
  const fileId = params.fileId as string;
  const router = useRouter();
  const { html, loadFailed, retry, save } = useHtmlDoc(fileId);
  const t = getTranslations('welddrive');

  const backButton = (
    <Button
      type="button"
      variant="ghost"
      onClick={() => router.history.back()}
      className="h-[30px] px-2 flex items-center gap-1.5 text-sm rounded-md text-muted-foreground hover:bg-accent hover:text-foreground transition-colors"
    >
      <ArrowLeft className="h-4 w-4" />
      {t.toolbar.back}
    </Button>
  );

  if (loadFailed) {
    return (
      <div className="flex h-full min-h-0 flex-col">
        <div className="flex h-12 shrink-0 items-center border-b px-2">{backButton}</div>
        <div className="p-6">
          <ErrorState message={t.documentLoadFailed} onRetry={retry} className="mx-auto max-w-lg" />
        </div>
      </div>
    );
  }
  if (html === null) return <FullScreenDocumentSkeleton />;

  return (
    <PaginatedDocEditor
      initialHtml={html}
      onChange={save}
      toolbarExtra={backButton}
    />
  );
}
