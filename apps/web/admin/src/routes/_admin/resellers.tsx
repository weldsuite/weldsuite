import { createFileRoute } from '@tanstack/react-router';
import { getResellersPage } from '@/app/resellers/fn';
import { ResellersPage } from '@/app/resellers/view';

export const Route = createFileRoute('/_admin/resellers')({
  loader: () => getResellersPage(),
  component: ResellersRoute,
});

function ResellersRoute() {
  return <ResellersPage {...Route.useLoaderData()} />;
}
