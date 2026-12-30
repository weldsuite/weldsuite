import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldcommerce/done/page';

export const Route = createFileRoute('/preview/weldcommerce/done')({
  component: PageComponent,
});
