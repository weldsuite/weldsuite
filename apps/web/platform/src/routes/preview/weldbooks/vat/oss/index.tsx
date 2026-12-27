import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldbooks/vat/oss/page';

export const Route = createFileRoute('/preview/weldbooks/vat/oss/')({
  component: PageComponent,
});
