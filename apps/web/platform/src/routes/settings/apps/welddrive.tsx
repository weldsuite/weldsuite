import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/settings/apps/welddrive/page';

export const Route = createFileRoute('/settings/apps/welddrive')({
  component: PageComponent,
});
