import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldinsights/overview/page';

export const Route = createFileRoute('/preview/weldinsights/overview/')({
  component: PageComponent,
});
