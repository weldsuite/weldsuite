import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldobjects/record-page';

export const Route = createFileRoute('/preview/objects/$slug/$recordId')({
  component: PageComponent,
});
