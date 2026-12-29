import { createFileRoute } from '@tanstack/react-router';
import WeldCrmSettingsPage from '@/app/settings/apps/weldcrm/page';

// Unauthenticated mirror of /settings/apps/weldcrm for help screenshots (see PreviewModeProvider).
export const Route = createFileRoute('/preview/settings/apps/weldcrm/')({
  validateSearch: (search: Record<string, unknown>): { tab?: string } => (typeof search.tab === 'string' ? { tab: search.tab } : {}),
  component: WeldCrmSettingsPage,
});
