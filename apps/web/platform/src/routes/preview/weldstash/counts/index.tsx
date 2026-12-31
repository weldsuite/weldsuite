import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldstash/counts/page';

export const Route = createFileRoute('/preview/weldstash/counts/')({
  staticData: { breadcrumb: { labelKey: 'stashCounting' } },
  component: PageComponent,
});
