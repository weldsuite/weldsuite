import { createFileRoute } from '@tanstack/react-router';
import { DrivePage } from '@/app/welddrive/components/drive-page';
import { WeldDriveSkeleton } from '@/app/welddrive/skeletons';

export const Route = createFileRoute('/welddrive/trash/')({
  component: () => <DrivePage view="trash" />,
  pendingComponent: WeldDriveSkeleton,
});
