/*
 * WeldDocs' list screens look like the other office apps'; a document's own
 * skeleton is `doc/doc-skeleton.tsx`. Route-tree code: skeleton imports only
 * (see `components/route-pending-skeleton.tsx`).
 */
import { OfficeTemplatesSkeleton } from '@/components/office-home/skeletons';

export { OfficeHomeSkeleton as WeldDocsHomeSkeleton } from '@/components/office-home/skeletons';

/** Templates (`/welddocs/templates`): the toolbar, then a page per template. */
export function WeldDocsTemplatesSkeleton() {
  return <OfficeTemplatesSkeleton tall />;
}
