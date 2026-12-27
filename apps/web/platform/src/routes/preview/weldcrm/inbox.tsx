import { createFileRoute } from '@tanstack/react-router';
import CrmInboxPage from '@/app/weldcrm/inbox/page';
import { CallProvider } from '@/contexts/call-context';
import '@/lib/breadcrumbs/types';

/** The page calls from the softphone, which the app's shell provides outside a preview. */
function PreviewInbox() {
  return (
    <CallProvider>
      <CrmInboxPage />
    </CallProvider>
  );
}

export const Route = createFileRoute('/preview/weldcrm/inbox')({
  staticData: { breadcrumb: { labelKey: 'inbox' } },
  component: PreviewInbox,
});
