import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/share/drive/page';
import { ShareDriveSkeleton } from '@/app/share/skeletons';

/** The public page of a WeldDrive file link: no session, outside the workspace shell. */
export const Route = createFileRoute('/s/drive/$token')({
  component: PageComponent,
  pendingComponent: ShareDriveSkeleton,
});
