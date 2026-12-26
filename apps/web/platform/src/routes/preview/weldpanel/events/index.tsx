import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldpanel/events/page';

export const Route = createFileRoute('/preview/weldpanel/events/')({
  component: PageComponent,
});
