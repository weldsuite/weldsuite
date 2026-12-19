import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldsign/templates/editor/page';
import { SignEditorSkeleton } from '@/app/weldsign/skeletons';

export const Route = createFileRoute('/weldsign/templates/$templateId/')({
  component: PageComponent,
  pendingComponent: SignEditorSkeleton,
});
