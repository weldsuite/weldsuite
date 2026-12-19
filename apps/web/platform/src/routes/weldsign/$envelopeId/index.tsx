import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldsign/envelope/page';
import { SignEditorSkeleton } from '@/app/weldsign/skeletons';

export const Route = createFileRoute('/weldsign/$envelopeId/')({
  component: PageComponent,
  pendingComponent: SignEditorSkeleton,
});
