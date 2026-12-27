import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldpanel/bots/page';

export const Route = createFileRoute('/preview/weldpanel/bots/')({
  component: PageComponent,
});
