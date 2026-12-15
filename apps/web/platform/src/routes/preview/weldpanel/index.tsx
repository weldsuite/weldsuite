import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldpanel/page';

export const Route = createFileRoute('/preview/weldpanel/')({
  component: PageComponent,
});
