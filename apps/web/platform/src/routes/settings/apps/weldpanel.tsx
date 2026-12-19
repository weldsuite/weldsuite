import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/settings/apps/weldpanel/page';
import { parseSettingsSearch } from '@/app/settings/apps/weldpanel/search';
import { SettingsMergeSkeleton } from '@/app/settings/apps/skeletons';

export const Route = createFileRoute('/settings/apps/weldpanel')({
  validateSearch: parseSettingsSearch,
  component: PageComponent,
  pendingComponent: SettingsMergeSkeleton,
});
