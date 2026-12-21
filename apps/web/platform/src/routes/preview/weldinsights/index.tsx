import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldinsights/page';

export const Route = createFileRoute('/preview/weldinsights/')({
  component: PageComponent,
});
