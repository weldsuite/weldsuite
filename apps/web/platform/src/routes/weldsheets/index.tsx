import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldsheets/page';
import { WeldSheetsHomeSkeleton } from '@/app/weldsheets/skeletons';

export const Route = createFileRoute('/weldsheets/')({
  component: PageComponent,
  pendingComponent: WeldSheetsHomeSkeleton,
});
