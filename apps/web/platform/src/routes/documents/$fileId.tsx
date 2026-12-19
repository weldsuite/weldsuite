import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/documents/[fileId]/page';
import { FullScreenDocumentSkeleton } from '@/app/documents/skeletons';

export const Route = createFileRoute('/documents/$fileId')({
  component: PageComponent,
  pendingComponent: FullScreenDocumentSkeleton,
});
