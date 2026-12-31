import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldknow/questions/page';

export const Route = createFileRoute('/preview/weldknow/questions/')({
  component: PageComponent,
});
