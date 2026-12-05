import { createServerFn } from '@tanstack/react-start';
import { loadLicencePage } from './data';

/** The licence page's data, on the server. */
export const getLicencePage = createServerFn({ method: 'GET' }).handler(() => loadLicencePage());
