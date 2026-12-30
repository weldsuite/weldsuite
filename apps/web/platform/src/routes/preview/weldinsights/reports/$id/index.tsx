import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldinsights/reports/page';

export const Route = createFileRoute('/preview/weldinsights/reports/$id/')({
  component: PageComponent,
});
