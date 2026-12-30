import { createFileRoute } from '@tanstack/react-router';
import WeldSignHome from '@/app/weldsign/page';
import { SignHomeSkeleton } from '@/app/weldsign/skeletons';

export const Route = createFileRoute('/weldsign/action-required')({
  component: () => <WeldSignHome folder="action_required" />,
  pendingComponent: SignHomeSkeleton,
});
