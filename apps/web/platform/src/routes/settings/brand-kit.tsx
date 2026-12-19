import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/settings/brand-kit/page';
import { SettingsFormPageSkeleton } from '@/app/settings/skeletons';

export const Route = createFileRoute('/settings/brand-kit')({
  component: PageComponent,
  pendingComponent: SettingsFormPageSkeleton,
});
