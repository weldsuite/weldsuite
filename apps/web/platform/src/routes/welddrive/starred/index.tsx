import { createFileRoute } from '@tanstack/react-router';
import { DrivePage } from '@/app/welddrive/components/drive-page';
import { WeldDriveSkeleton } from '@/app/welddrive/skeletons';

export const Route = createFileRoute('/welddrive/starred/')({
  component: () => <DrivePage view="starred" />,
  pendingComponent: WeldDriveSkeleton,
});
