import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldforms/form/logic/page';
import { parseLogicSearch } from '@/app/weldforms/form/logic/search';
import { WeldformsLogicSkeleton } from '@/app/weldforms/skeletons';

export const Route = createFileRoute('/weldforms/$formId/logic')({
  validateSearch: parseLogicSearch,
  component: PageComponent,
  pendingComponent: WeldformsLogicSkeleton,
});
