import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/settings/brand-kit/page';

export const Route = createFileRoute('/settings/brand-kit')({
  component: PageComponent,
});
