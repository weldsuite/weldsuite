import { createFileRoute } from '@tanstack/react-router';
import { DrivePage } from '@/app/welddrive/components/drive-page';
import { WeldDriveSkeleton } from '@/app/welddrive/skeletons';

export const Route = createFileRoute('/welddrive/all-files/')({
  component: () => <DrivePage view="all-files" />,
  pendingComponent: WeldDriveSkeleton,
});
