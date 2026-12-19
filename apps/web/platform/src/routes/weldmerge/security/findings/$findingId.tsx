import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldmerge/security/findings/[findingId]/page';
import '@/lib/breadcrumbs/types';
import { MergeFindingSkeleton } from '@/app/weldmerge/skeletons';

// The id is not a name a person recognises, so the crumb is left out and the
// back button of the page leads to the list.
export const Route = createFileRoute('/weldmerge/security/findings/$findingId')({
  staticData: { breadcrumb: { hidden: true } },
  component: PageComponent,
  pendingComponent: MergeFindingSkeleton,
});
