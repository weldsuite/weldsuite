import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldstash/shipping/page';

export const Route = createFileRoute('/preview/weldstash/shipping/')({
  component: PageComponent,
});
