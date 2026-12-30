import { createFileRoute } from '@tanstack/react-router';
import { inStashSection } from '@/app/weldstash/components/section-tabs';
import PageComponent from '@/app/weldstash/products/page';

export const Route = createFileRoute('/preview/weldstash/products/')({
  staticData: { breadcrumb: { labelKey: 'stashProducts' } },
  component: inStashSection(PageComponent, 'stock', 'products'),
});
