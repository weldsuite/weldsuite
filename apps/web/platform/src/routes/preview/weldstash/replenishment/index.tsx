import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldstash/replenishment/page';

export const Route = createFileRoute('/preview/weldstash/replenishment/')({
  component: PageComponent,
});
