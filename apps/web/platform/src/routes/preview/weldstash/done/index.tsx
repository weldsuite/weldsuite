import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldstash/done/page';

export const Route = createFileRoute('/preview/weldstash/done/')({
  component: PageComponent,
});
