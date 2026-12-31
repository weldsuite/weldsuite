import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldknow/import/page';

export const Route = createFileRoute('/preview/weldknow/import/')({
  component: PageComponent,
});
