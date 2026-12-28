import { useParams } from '@/lib/router';
import { useRouter } from '@tanstack/react-router';
import { Button } from '@weldsuite/ui/components/button';
import { ErrorState } from '@weldsuite/ui/components/error-banner';
import { ArrowLeft } from 'lucide-react';
import { toast } from 'sonner';
import { PaginatedDocEditor } from '@/components/paginated-doc-editor/paginated-doc-editor';
import { UnsavedChangesGuard } from '@/components/shared/unsaved-changes-guard';
import { useDriveFile } from '@/hooks/queries/use-drive-queries';
import { useHtmlDoc } from '@/lib/documents/use-html-doc';
import { cn } from '@/lib/utils';
import { getTranslations } from '@/lib/i18n';
import { FullScreenDocumentSkeleton } from '../skeletons';

/**
 * Shared full-screen document editor — focus-mode surface reachable from any
 * inline editor's "expand" affordance and from Weld Drive. Standalone
 * paginated (A4) contenteditable; keyed by the backing file id. The header
 * names the document and says whether it is saved.
 */
export default function FullScreenDocumentPage() {
  const params = useParams();
  const fileId = params.fileId as string;
  const router = useRouter();
  const t = getTranslations('welddrive');
  const { html, loadFailed, retry, save, saveNow, status } = useHtmlDoc(fileId, () => toast.error(t.documentStatus.leftUnsaved));
  const name = useDriveFile(fileId).data?.data?.fileName;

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
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex h-12 shrink-0 items-center gap-2 border-b px-2">
        {backButton}
        <h1 className="min-w-0 truncate text-sm font-medium">{name}</h1>
        <span
          role="status"
          className={cn('ml-auto shrink-0 px-2 text-xs', status === 'error' ? 'text-destructive' : 'text-muted-foreground')}
        >
          {status === 'error' && t.documentStatus.notSaved}
          {status === 'saved' && t.documentStatus.saved}
          {(status === 'dirty' || status === 'saving') && t.documentStatus.saving}
        </span>
        {status === 'error' && (
          <Button type="button" variant="outline" size="sm" className="h-7 shrink-0" onClick={saveNow}>
            {t.documentStatus.saveAgain}
          </Button>
        )}
      </div>
      <div className="min-h-0 flex-1">
        <PaginatedDocEditor initialHtml={html} onChange={save} />
      </div>
      {/* What is still being saved is saved on the way out; what can't be saved is asked about. */}
      <UnsavedChangesGuard dirty={status === 'error'} />
    </div>
  );
}
