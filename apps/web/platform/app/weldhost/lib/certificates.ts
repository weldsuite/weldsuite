import type { DomainCertificate } from '@weldsuite/core-api-client/schemas/domains';

/** Whether any host name of the domain is served with a valid certificate now. */
export function hasValidCertificate(certificates: DomainCertificate[] | undefined): boolean {
  return !!certificates?.some(({ status }) => status === 'active' || status === 'renewal_failed');
}
