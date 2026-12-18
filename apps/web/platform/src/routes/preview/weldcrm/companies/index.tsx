import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldcrm/companies/page';

export const Route = createFileRoute('/preview/weldcrm/companies/')({
  component: PageComponent,
});
