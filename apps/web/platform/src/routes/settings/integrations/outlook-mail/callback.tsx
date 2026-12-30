import { createFileRoute } from '@tanstack/react-router';
import OutlookMailCallbackClient from '@/app/settings/integrations/outlook-mail/callback-client';

export const Route = createFileRoute('/settings/integrations/outlook-mail/callback')({
  component: OutlookMailCallbackClient,
});
