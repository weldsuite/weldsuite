import { createFileRoute } from '@tanstack/react-router';
import { inStashSection } from '@/app/weldstash/components/section-tabs';
import PageComponent from '@/app/weldstash/replenishment/page';
import { StashReplenishmentSkeleton } from '@/app/weldstash/skeletons';

/**
 * `?tab=` selects the tab (reorder, items, settings) and `?plan=` opens an
 * item's panel, so a link to either survives a reload and can be shared.
 */
export const Route = createFileRoute('/weldstash/replenishment/')({
  validateSearch: (search: Record<string, unknown>): { tab?: string; plan?: string } => ({
    tab: typeof search.tab === 'string' ? search.tab : undefined,
    plan: typeof search.plan === 'string' ? search.plan : undefined,
  }),
  staticData: { breadcrumb: { labelKey: 'stashReplenishment' } },
  component: inStashSection(PageComponent, 'buying', 'suggestions'),
  pendingComponent: StashReplenishmentSkeleton,
});
