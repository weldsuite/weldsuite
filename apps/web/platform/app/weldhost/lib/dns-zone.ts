/**
 * Which DNS zones WeldHost manages (records editable, delegation polled):
 * Hetzner zones, which WeldHost keeps in Hetzner's Cloud DNS behind branded
 * nameservers (ADR HOST-008). Any other row is a zone record kept by hand, and
 * host-api answers it as unmanaged.
 */

/** Whether WeldHost manages zones of this provider. */
export function isManagedDnsProvider(provider: string | null | undefined): boolean {
  return provider === 'hetzner';
}

/**
 * Whether a domain's zone lives at a DNS provider WeldHost manages: its
 * records can be edited there and its delegation is worth polling. A zone
 * row without an external zone id has nothing at the provider yet.
 */
export function isManagedDnsZone(
  zone: { provider?: string | null; externalZoneId?: string | null } | null | undefined,
): boolean {
  return isManagedDnsProvider(zone?.provider) && !!zone?.externalZoneId;
}
