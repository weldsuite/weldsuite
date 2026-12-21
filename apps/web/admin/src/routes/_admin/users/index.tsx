import { createFileRoute } from '@tanstack/react-router';
import { z } from 'zod';
import { getUsersPage } from '@/app/users/fn';
import { UsersPage } from '@/app/users/view';

const searchSchema = z.object({
  search: z.coerce.string<string>().max(255).optional().catch(undefined),
});

export const Route = createFileRoute('/_admin/users/')({
  validateSearch: searchSchema,
  loaderDeps: ({ search }) => search,
  loader: ({ deps }) => getUsersPage({ data: deps }),
  component: UsersRoute,
});

function UsersRoute() {
  return <UsersPage {...Route.useLoaderData()} />;
}
