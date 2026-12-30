import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/browser-panel/page';
import { BrowserPanelSkeleton } from '@/app/browser-panel/skeletons';

export const Route = createFileRoute('/browser-panel')({
  component: PageComponent,
  pendingComponent: BrowserPanelSkeleton,
});
