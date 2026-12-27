import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/settings/apps/weldhr/page';

// Unauthenticated mirror of /settings/apps/weldhr for help screenshots (see PreviewModeProvider).
export const Route = createFileRoute('/preview/settings/apps/weldhr/')({
  validateSearch: (search: Record<string, unknown>): { tab?: string } => (typeof search.tab === 'string' ? { tab: search.tab } : {}),
  component: PageComponent,
});
