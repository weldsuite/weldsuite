import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldreach/setup/page';
import '@/lib/breadcrumbs/types';
import { ReachSetupSkeleton } from '@/app/weldreach/skeletons';

/** `?step=` is the wizard step, so Back works. */
export const Route = createFileRoute('/weldreach/setup/')({
  validateSearch: (search: Record<string, unknown>): { step?: string } => ({
    step: typeof search.step === 'string' ? search.step : undefined,
  }),
  staticData: { breadcrumb: { labelKey: 'setUp' } },
  component: PageComponent,
  pendingComponent: ReachSetupSkeleton,
});
