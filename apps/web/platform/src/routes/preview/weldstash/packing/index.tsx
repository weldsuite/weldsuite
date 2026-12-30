import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldstash/packing/page';

export const Route = createFileRoute('/preview/weldstash/packing/')({
  staticData: { breadcrumb: { labelKey: 'stashPacking' } },
  component: PageComponent,
});
