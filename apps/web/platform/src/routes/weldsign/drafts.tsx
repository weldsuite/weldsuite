import { createFileRoute } from '@tanstack/react-router';
import WeldSignHome from '@/app/weldsign/page';
import { SignHomeSkeleton } from '@/app/weldsign/skeletons';

export const Route = createFileRoute('/weldsign/drafts')({
  component: () => <WeldSignHome folder="drafts" />,
  pendingComponent: SignHomeSkeleton,
});
