import { isExternalDomainRegistrar } from '@weldsuite/core-api-client/schemas/domains';

/**
 * Whether the UI offers "Remove domain". The backend only soft-deletes the row
 * (and refuses a domain WeldReach uses); it never cancels a registration at the
 * registrar. So only domains WeldSuite did not register and pay for qualify:
 * ones brought in from another registrar, and unfinished (pending) or
 * cancelled ones.
 */
export function canRemoveDomain(domain: {
  registrar?: string | null;
  status?: string | null;
}): boolean {
  if (isExternalDomainRegistrar(domain.registrar)) return true;
  return domain.status === 'pending' || domain.status === 'cancelled';
}
