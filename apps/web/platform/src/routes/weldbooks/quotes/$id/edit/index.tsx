import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldbooks/quotes/[id]/edit/page';
import { WeldbooksDocumentEditorSkeleton } from '@/app/weldbooks/skeletons';

export const Route = createFileRoute('/weldbooks/quotes/$id/edit/')({
  component: PageComponent,
  pendingComponent: WeldbooksDocumentEditorSkeleton,
});
