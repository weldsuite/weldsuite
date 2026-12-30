import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldcommerce/analytics/figures-page';

export const Route = createFileRoute('/preview/weldcommerce/figures')({
  component: PageComponent,
});
