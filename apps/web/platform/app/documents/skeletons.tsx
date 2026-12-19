import { ScreenSkeleton } from '@weldsuite/ui/components/screen-skeleton';
import { DocSkeleton } from '@/app/welddocs/doc/doc-skeleton';

/*
 * Skeleton of the full-screen document editor. Route-tree code: skeleton
 * imports only (see `components/route-pending-skeleton.tsx`).
 */

/** The full-screen document (`/documents/$fileId`): the paginated editor's toolbar and a blank A4 page (WeldDocs' document skeleton). */
export function FullScreenDocumentSkeleton() {
  return (
    <ScreenSkeleton>
      <DocSkeleton />
    </ScreenSkeleton>
  );
}
