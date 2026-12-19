import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/social/approvals/page';

export const Route = createFileRoute('/preview/social/approvals/')({
  component: PageComponent,
});
