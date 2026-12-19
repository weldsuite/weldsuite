import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldsheets/sheet/page';
import { WeldSheetSkeleton } from '@/app/weldsheets/skeletons';

export const Route = createFileRoute('/weldsheets/$sheetId/')({
  component: PageComponent,
  pendingComponent: WeldSheetSkeleton,
});
