import { createFileRoute, redirect } from '@tanstack/react-router';
import { PassProjectSecretsSkeleton } from '@/app/weldpass/skeletons';

// Projects moved from /weldpass/{projectId} to /weldpass/projects/{projectId}
// when the password list became the module's landing page. Old links and
// bookmarks land on the project, with `?env=` kept.
export const Route = createFileRoute('/weldpass/$projectId/')({
  beforeLoad: ({ params, location }) => {
    throw redirect({
      href: `/weldpass/projects/${encodeURIComponent(params.projectId)}${location.searchStr}`,
      replace: true,
    });
  },
  pendingComponent: PassProjectSecretsSkeleton,
});
