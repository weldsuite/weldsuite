import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/welddocs/page';
import { WeldDocsHomeSkeleton } from '@/app/welddocs/skeletons';

export const Route = createFileRoute('/welddocs/')({
  component: PageComponent,
  pendingComponent: WeldDocsHomeSkeleton,
});
