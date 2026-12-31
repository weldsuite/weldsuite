import { createFileRoute } from '@tanstack/react-router';
import WeldSignHome from '@/app/weldsign/page';
import { SignHomeSkeleton } from '@/app/weldsign/skeletons';

export const Route = createFileRoute('/weldsign/in-progress')({
  component: () => <WeldSignHome folder="in_progress" />,
  pendingComponent: SignHomeSkeleton,
});
