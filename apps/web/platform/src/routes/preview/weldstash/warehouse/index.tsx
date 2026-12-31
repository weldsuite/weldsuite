import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldstash/warehouse/page';

export const Route = createFileRoute('/preview/weldstash/warehouse/')({
  component: PageComponent,
});
