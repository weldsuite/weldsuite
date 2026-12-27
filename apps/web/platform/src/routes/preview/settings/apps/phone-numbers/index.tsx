import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/settings/apps/phone-numbers/page';

// The phone numbers settings, for their help screenshot (apps/web/docs/scripts/screenshots/weldcall.mjs).
export const Route = createFileRoute('/preview/settings/apps/phone-numbers/')({
  component: PageComponent,
});
