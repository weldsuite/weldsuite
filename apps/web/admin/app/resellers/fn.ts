import { createServerFn } from '@tanstack/react-start';
import { loadResellersPage } from './data';

/** The resellers' data, on the server. */
export const getResellersPage = createServerFn({ method: 'GET' })
  .handler(() => loadResellersPage());
