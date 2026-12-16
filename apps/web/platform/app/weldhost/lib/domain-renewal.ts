import { isExternalDomainRegistrar } from '@weldsuite/core-api-client/schemas/domains';

/**
 * Whether the UI offers "Renew now": domains WeldSuite registered at Realtime
 * Register, once registered. External domains (brought in from another
 * registrar) and `cloudflare` ones are renewed elsewhere, and the backend
 * answers 400 for them.
 */
export function canRenewDomain(domain: {
  registrar?: string | null;
  status?: string | null;
}): boolean {
  if (isExternalDomainRegistrar(domain.registrar)) return false;
  if (domain.registrar === 'cloudflare') return false;
  return domain.status === 'active' || domain.status === 'expired';
}
