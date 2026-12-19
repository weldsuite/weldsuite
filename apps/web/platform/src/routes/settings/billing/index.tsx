import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/settings/billing/page';
import { SettingsBillingSkeleton } from '@/app/settings/skeletons';

export const Route = createFileRoute('/settings/billing/')({
  component: PageComponent,
  pendingComponent: SettingsBillingSkeleton,
});
