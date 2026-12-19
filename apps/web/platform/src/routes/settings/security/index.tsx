import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/settings/security/page';
import { SettingsSecuritySkeleton } from '@/app/settings/skeletons';

export const Route = createFileRoute('/settings/security/')({
  component: PageComponent,
  pendingComponent: SettingsSecuritySkeleton,
});
