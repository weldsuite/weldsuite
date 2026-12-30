import { createFileRoute } from '@tanstack/react-router';
import { inStashSection } from '@/app/weldstash/components/section-tabs';
import PageComponent from '@/app/weldstash/replenishment/page';

export const Route = createFileRoute('/preview/weldstash/replenishment/')({
  staticData: { breadcrumb: { labelKey: 'stashReplenishment' } },
  component: inStashSection(PageComponent, 'buying', 'suggestions'),
});
