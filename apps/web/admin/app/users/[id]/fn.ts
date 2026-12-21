import { notFound } from '@tanstack/react-router';
import { createServerFn } from '@tanstack/react-start';
import { z } from 'zod';
import { loadUserDetailPage } from './data';

/** The user page's data, on the server; 404 when there is no such user. */
export const getUserDetailPage = createServerFn({ method: 'GET' })
  .validator(z.object({ id: z.string().min(1).max(255) }))
  .handler(async ({ data }) => {
    const page = await loadUserDetailPage(data);
    if (!page) throw notFound();
    return page;
  });
