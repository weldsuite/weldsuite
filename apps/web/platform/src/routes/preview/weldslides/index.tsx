import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldslides/page';

export const Route = createFileRoute('/preview/weldslides/')({
  component: PageComponent,
});
