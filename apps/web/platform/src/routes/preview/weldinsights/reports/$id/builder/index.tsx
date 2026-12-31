import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldinsights/builder/page';

export const Route = createFileRoute('/preview/weldinsights/reports/$id/builder/')({
  component: PageComponent,
});
