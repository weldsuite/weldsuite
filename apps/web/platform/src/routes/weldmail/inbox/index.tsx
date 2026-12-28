import { createFileRoute, redirect } from '@tanstack/react-router';

/** An old address of the inbox: `/weldmail` opens the mailbox this person lands on. */
export const Route = createFileRoute('/weldmail/inbox/')({
  beforeLoad: () => {
    throw redirect({ to: '/weldmail', replace: true });
  },
});
