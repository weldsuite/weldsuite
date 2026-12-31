import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldstash/buying/page';

export const Route = createFileRoute('/preview/weldstash/buying/')({
  component: PageComponent,
});
