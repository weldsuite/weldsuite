import { createServerFn } from '@tanstack/react-start';
import { loadAdResultsPage } from './data';

/** The Ad results page's data, on the server. */
export const getAdResultsPage = createServerFn({ method: 'GET' }).handler(() => loadAdResultsPage());
