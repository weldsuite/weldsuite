import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldstash/rounds/page';

export const Route = createFileRoute('/preview/weldstash/rounds/$roundId/')({
  staticData: { breadcrumb: { labelKey: 'stashPicking' } },
  component: PageComponent,
});
