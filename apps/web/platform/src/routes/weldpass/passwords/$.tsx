import { createFileRoute, redirect } from '@tanstack/react-router';
import { PassListSkeleton } from '@/app/weldpass/skeletons';

// /weldpass/passwords/{health,vaults,vaults/…} moved up to /weldpass/… (see ./index.tsx).
export const Route = createFileRoute('/weldpass/passwords/$')({
  beforeLoad: ({ params, location }) => {
    const hash = location.hash ? `#${location.hash}` : '';
    throw redirect({
      href: `/weldpass/${params._splat ?? ''}${location.searchStr}${hash}`,
      replace: true,
    });
  },
  pendingComponent: PassListSkeleton,
});
