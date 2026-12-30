import { createFileRoute } from '@tanstack/react-router';
import WeldSignHome from '@/app/weldsign/page';
import { SignHomeSkeleton } from '@/app/weldsign/skeletons';

export const Route = createFileRoute('/weldsign/completed')({
  component: () => <WeldSignHome folder="completed" />,
  pendingComponent: SignHomeSkeleton,
});
