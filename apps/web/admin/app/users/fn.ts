import { createServerFn } from '@tanstack/react-start';
import { z } from 'zod';
import { loadUsersPage } from './data';

/** The users list for the search, on the server. */
export const getUsersPage = createServerFn({ method: 'GET' })
  .validator(z.object({ search: z.string().max(255) }).partial())
  .handler(({ data }) => loadUsersPage(data));
