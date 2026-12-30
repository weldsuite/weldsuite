import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldstash/questions/page';

export const Route = createFileRoute('/preview/weldstash/questions/')({
  component: PageComponent,
});
