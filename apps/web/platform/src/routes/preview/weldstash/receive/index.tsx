import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldstash/receive/page';

export const Route = createFileRoute('/preview/weldstash/receive/')({
  staticData: { breadcrumb: { labelKey: 'stashReceive' } },
  component: PageComponent,
});
