import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/social/queue/page';

export const Route = createFileRoute('/preview/social/queue/')({
  component: PageComponent,
});
