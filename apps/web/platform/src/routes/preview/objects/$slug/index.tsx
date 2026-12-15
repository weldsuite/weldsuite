import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldobjects/list-page';

export const Route = createFileRoute('/preview/objects/$slug/')({
  component: PageComponent,
});
