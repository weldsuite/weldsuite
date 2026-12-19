import { createFileRoute, Outlet } from '@tanstack/react-router';
import LayoutComponent from '@/app/weldmail/layout';
import { MailModuleSkeleton } from '@/app/weldmail/skeletons';
import { abandonMailOpen, startMailOpen } from '@/app/weldmail/lib/open-timing';

export const Route = createFileRoute('/weldmail')({
  component: () => <LayoutComponent><Outlet /></LayoutComponent>,
  // Module header + the opened screen's skeleton; a mailbox screen also draws the
  // conversation list around it (MailModuleSkeleton).
  pendingComponent: MailModuleSkeleton,
  // Time opening mail (app/weldmail/lib/open-timing.ts). The root match is
  // only `enter` on the first route the app resolves, i.e. a page load.
  beforeLoad: ({ cause, matches }) => {
    if (cause === 'enter') startMailOpen(matches[0]?.cause === 'enter');
  },
  onLeave: () => abandonMailOpen(),
});
