import { createFileRoute } from '@tanstack/react-router';
import { getUserDetailPage } from '@/app/users/[id]/fn';
import { UserDetailPage } from '@/app/users/[id]/view';

export const Route = createFileRoute('/_admin/users/$id')({
  loader: ({ params }) => getUserDetailPage({ data: { id: params.id } }),
  component: UserDetailRoute,
});

function UserDetailRoute() {
  return <UserDetailPage {...Route.useLoaderData()} />;
}
