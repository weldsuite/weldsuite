/**
 * Applying the install licence, as a server function. The body is in
 * `./licence.server.ts`; the export here keeps its signature and runs it on the
 * server.
 */
import { createServerFn } from '@tanstack/react-start';
import { applyLicence as applyLicenceOnServer } from './licence.server';

type Server = typeof import('./licence.server');

const applyLicenceFn = createServerFn({ method: 'POST' })
  .validator((args: Parameters<Server['applyLicence']>) => args)
  .handler(({ data }) => applyLicenceOnServer(...data));
export const applyLicence = (...args: Parameters<Server['applyLicence']>) => applyLicenceFn({ data: args });
