import '@tanstack/react-start/server-only';

import { requireAdmin } from '@/lib/auth';
import { listUsers } from '@/lib/users-data';

export type UsersSearchParams = { search?: string };

/** The users matching the search, each with their workspaces. */
export async function loadUsersPage(searchParams: UsersSearchParams) {
  await requireAdmin();
  const search = (searchParams.search ?? '').trim();

  const users = await listUsers({ search });

  return { users, search };
}

export type UsersPageData = NonNullable<Awaited<ReturnType<typeof loadUsersPage>>>;
