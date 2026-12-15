import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldmerge/pull-requests/page';

export const Route = createFileRoute('/preview/weldmerge/pull-requests/')({
  component: PageComponent,
});
