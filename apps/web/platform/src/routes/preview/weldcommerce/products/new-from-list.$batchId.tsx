import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldcommerce/products/new-from-list/page';

export const Route = createFileRoute('/preview/weldcommerce/products/new-from-list/$batchId')({
  component: PageComponent,
});
