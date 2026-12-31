import { createFileRoute } from '@tanstack/react-router';
import { WriteForTemplatePage } from '@/app/weldsign/write/page';
import { DocSkeleton } from '@/app/welddocs/doc/doc-skeleton';

export const Route = createFileRoute('/weldsign/templates/$templateId/write')({
  // The document to change; without it a new one is written.
  validateSearch: (search: Record<string, unknown>): { document?: string } => ({
    document: typeof search.document === 'string' ? search.document : undefined,
  }),
  component: WriteForTemplatePage,
  pendingComponent: DocSkeleton,
});
