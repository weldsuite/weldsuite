import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldknow/done/page';

export const Route = createFileRoute('/preview/weldknow/done/')({
  component: PageComponent,
});
