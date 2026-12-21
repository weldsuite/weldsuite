import { UsersList } from './users-list';
import type { UsersPageData } from './data';

export function UsersPage({ users, search }: Readonly<UsersPageData>) {
  return <UsersList users={users} initialSearch={search} />;
}
