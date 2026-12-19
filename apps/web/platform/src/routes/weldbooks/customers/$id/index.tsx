import { createFileRoute, redirect } from '@tanstack/react-router';
import { WeldbooksListSkeleton } from '@/app/weldbooks/skeletons';

// A contact opens in the shared object panel on the Contacts list; the old
// detail URL lands there with the panel expanded to fullscreen.
export const Route = createFileRoute('/weldbooks/customers/$id/')({
  beforeLoad: ({ params }) => {
    throw redirect({
      href: `/weldbooks/contacts?stack=weldbooks_contact:${encodeURIComponent(params.id)}:fullscreen`,
      replace: true,
    });
  },
  pendingComponent: WeldbooksListSkeleton,
});
