import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldmail/setup/page';
import { MailSetupSkeleton } from '@/app/weldmail/skeletons';

export const Route = createFileRoute('/weldmail/setup/')({
  component: PageComponent,
  pendingComponent: MailSetupSkeleton,
});
