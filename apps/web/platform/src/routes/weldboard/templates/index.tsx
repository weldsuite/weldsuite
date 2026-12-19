import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldboard/templates/page';
import { WeldBoardTemplatesSkeleton } from '@/app/weldboard/skeletons';

export const Route = createFileRoute('/weldboard/templates/')({
  component: PageComponent,
  pendingComponent: WeldBoardTemplatesSkeleton,
});
