import { createFileRoute, redirect } from '@tanstack/react-router';

// The password list moved from /weldpass/passwords to /weldpass. Old links and
// bookmarks (and older WeldPass extensions) land there with `?vault=` and
// `?item=` kept.
export const Route = createFileRoute('/weldpass/passwords/')({
  beforeLoad: ({ location }) => {
    throw redirect({ href: `/weldpass${location.searchStr}`, replace: true });
  },
});
