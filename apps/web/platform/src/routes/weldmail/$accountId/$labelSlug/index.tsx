import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldmail/[accountId]/[labelSlug]/page';
import { MailEmptyPaneSkeleton } from '@/app/weldmail/skeletons';

export const Route = createFileRoute('/weldmail/$accountId/$labelSlug/')({
  component: PageComponent,
  pendingComponent: MailEmptyPaneSkeleton,
});
