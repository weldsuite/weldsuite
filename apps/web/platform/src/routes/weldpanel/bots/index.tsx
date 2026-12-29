import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldpanel/bots/page';
import { PanelBotsSkeleton } from '@/app/weldpanel/skeletons';

export const Route = createFileRoute('/weldpanel/bots/')({
  component: PageComponent,
  pendingComponent: PanelBotsSkeleton,
});
