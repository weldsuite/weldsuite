import { createFileRoute } from '@tanstack/react-router';
import { DrivePage } from '@/app/welddrive/components/drive-page';
import { WeldDriveSkeleton } from '@/app/welddrive/skeletons';

export const Route = createFileRoute('/welddrive/shared/')({
  component: () => <DrivePage view="shared" />,
  pendingComponent: WeldDriveSkeleton,
});
