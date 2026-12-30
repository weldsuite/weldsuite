import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldcommerce/orders/from-text/page';

export const Route = createFileRoute('/preview/weldcommerce/orders/from-text')({
  component: PageComponent,
});
