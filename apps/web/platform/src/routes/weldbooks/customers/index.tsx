import { createFileRoute, redirect } from '@tanstack/react-router';
import { withQuery } from '@/lib/with-query';
import { WeldbooksListSkeleton } from '@/app/weldbooks/skeletons';

// Customers and suppliers are one Contacts list; old links and bookmarks land there with the role set
// (and every other parameter, such as an open panel's `?stack=`, kept).
export const Route = createFileRoute('/weldbooks/customers/')({
  beforeLoad: ({ location }) => {
    const params = new URLSearchParams(location.searchStr);
    params.set('role', 'customer');
    throw redirect({ href: withQuery('/weldbooks/contacts', params.toString()), replace: true });
  },
  pendingComponent: WeldbooksListSkeleton,
});
