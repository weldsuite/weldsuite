import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldforms/form/settings/page';
import { WeldformsSettingsSkeleton } from '@/app/weldforms/skeletons';

export const Route = createFileRoute('/weldforms/$formId/settings')({
  component: PageComponent,
  pendingComponent: WeldformsSettingsSkeleton,
});
