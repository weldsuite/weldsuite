import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/settings/page';
import { SettingsProfileSkeleton } from '@/app/settings/skeletons';

export const Route = createFileRoute('/settings/')({
  component: PageComponent,
  pendingComponent: SettingsProfileSkeleton,
});
