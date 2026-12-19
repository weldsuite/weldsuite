import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldmail/unified/[labelSlug]/page';
import { MailEmptyPaneSkeleton } from '@/app/weldmail/skeletons';

export const Route = createFileRoute('/weldmail/unified/$labelSlug/')({
  component: PageComponent,
  pendingComponent: MailEmptyPaneSkeleton,
});
