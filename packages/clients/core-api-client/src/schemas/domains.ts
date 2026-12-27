/**
 * Domain schemas (Zod 4)
 *
 * Single source of truth for the `/api/domains/*` surface on `app-api`.
 * Supersedes the older `weldhost.ts` and `host-domains.ts` schemas.
 */

import { z } from 'zod';

// ============================================================================
// Contact — fields Cloudflare Registrar accepts on registration
// ============================================================================

export const contactSchema = z.object({
  firstName: z.string().min(1),
  lastName: z.string().min(1),
  organization: z.string().optional(),
  email: z.string().email(),
  phone: z.string().min(1),
  address1: z.string().min(1),
  address2: z.string().optional(),
  city: z.string().min(1),
  state: z.string().optional(),
  postalCode: z.string().min(1),
  country: z.string().length(2),
});

export type ContactInput = z.infer<typeof contactSchema>;

// ============================================================================
// Input schemas
// ============================================================================

export const listDomainsQuery = z.object({
  page: z.coerce.number<number>().int().min(1).optional().default(1),
  pageSize: z.coerce.number<number>().int().min(1).max(100).optional().default(20),
  search: z.string().optional(),
  status: z.enum(['all', 'active', 'pending', 'expired', 'suspended', 'cancelled']).optional(),
  sortBy: z.enum(['fullDomain', 'status', 'expiresAt', 'createdAt']).optional(),
  sortOrder: z.enum(['asc', 'desc']).optional(),
  cursor: z.string().optional(),
  limit: z.coerce.number<number>().int().min(1).max(100).optional(),
});

export const domainSearchQuery = z.object({
  q: z.string().min(2),
  limit: z.coerce.number<number>().min(1).max(50).optional().default(20),
});

export const domainCheckInput = z.object({
  domains: z.array(z.string().min(1)).min(1).max(20),
});

export const createDomainSchema = z.object({
  name: z.string().min(1).max(255),
  tld: z.string().min(1).max(50),
  fullDomain: z.string().min(1).max(255),
  status: z.enum(['active', 'pending', 'expired', 'suspended', 'cancelled']).optional().default('pending'),
  registrar: z.string().max(255).optional(),
  nameservers: z.array(z.string()).optional(),
  customNameservers: z.boolean().optional().default(false),
  autoRenew: z.boolean().optional().default(true),
  privacyProtection: z.boolean().optional().default(false),
  locked: z.boolean().optional().default(true),
  notes: z.string().optional(),
});

export const updateDomainSchema = z.object({
  name: z.string().min(1).max(255).optional(),
  tld: z.string().min(1).max(50).optional(),
  fullDomain: z.string().min(1).max(255).optional(),
  status: z.enum(['active', 'pending', 'expired', 'suspended', 'cancelled']).optional(),
  registrar: z.string().max(255).optional(),
  externalRegistrarId: z.string().max(255).nullish(),
  registrarStatus: z.string().max(100).optional(),
  registrarSyncedAt: z.string().datetime().optional(),
  registeredAt: z.string().datetime().optional(),
  expiresAt: z.string().datetime().optional(),
  renewedAt: z.string().datetime().optional(),
  nameservers: z.array(z.string()).optional(),
  customNameservers: z.boolean().optional(),
  nameserverVerified: z.boolean().optional(),
  nameserverVerificationPending: z.boolean().optional(),
  autoRenew: z.boolean().optional(),
  privacyProtection: z.boolean().optional(),
  locked: z.boolean().optional(),
  sslEnabled: z.boolean().optional(),
  emailForwardingEnabled: z.boolean().optional(),
  authCode: z.string().max(255).optional(),
  authCodeExpiresAt: z.string().datetime().optional(),
  registrantContact: z.record(z.string(), z.unknown()).optional(),
  adminContact: z.record(z.string(), z.unknown()).optional(),
  techContact: z.record(z.string(), z.unknown()).optional(),
  billingContact: z.record(z.string(), z.unknown()).optional(),
  notes: z.string().optional(),
  metadata: z.record(z.string(), z.unknown()).optional(),
});

const EXTERNAL_DOMAIN_PATTERN = /^(?!-)[a-z0-9-]+(\.[a-z0-9-]+)+$/;

/** Special-use TLDs (RFC 2606 / 6761 / 6762): a TXT record on them can never be verified. */
export const RESERVED_TLDS = ['example', 'test', 'invalid', 'localhost', 'local'] as const;

/**
 * Why a domain can't be added as an external domain, or null when it can.
 * Shared by the API schema and the platform's add-domain form.
 */
export function externalDomainProblem(domain: string): 'invalid' | 'reserved' | null {
  const value = domain.trim().toLowerCase();
  if (value.length < 3 || value.length > 253 || !EXTERNAL_DOMAIN_PATTERN.test(value)) {
    return 'invalid';
  }
  const tld = value.slice(value.lastIndexOf('.') + 1);
  return (RESERVED_TLDS as readonly string[]).includes(tld) ? 'reserved' : null;
}

export const externalDomainSchema = z.object({
  domain: z
    .string()
    .trim()
    .toLowerCase()
    .min(3)
    .max(253)
    .regex(EXTERNAL_DOMAIN_PATTERN, 'Enter a valid fully-qualified domain name (e.g. example.com)')
    .refine((value) => externalDomainProblem(value) !== 'reserved', {
      message: 'This top-level domain is reserved and can never be verified',
    }),
  registrar: z.string().max(255).optional(),
});

export const MAX_CHECKOUT_DOMAINS = 10;

export const checkoutInput = z
  .object({
    /** Single-domain checkout (legacy). Prefer `domains` for a cart. */
    domain: z.string().min(3).optional(),
    /** One Stripe session covering every selected domain. */
    domains: z.array(z.string().min(3)).min(1).max(MAX_CHECKOUT_DOMAINS).optional(),
    contact: contactSchema.optional(),
    autoRenew: z.boolean().optional().default(true),
    privacyProtection: z.boolean().optional().default(false),
    /** Only 1-year terms are billed and registered today. */
    years: z.coerce.number<number>().int().min(1).max(1).optional().default(1),
    /** Optional Stripe price override; price is resolved server-side from the pricing table by default. */
    stripePriceId: z.string().nullish(),
    /**
     * The total shown to private people, in cents including VAT. When it is no
     * longer what they would pay, the checkout answers 409 `PRICE_CHANGED`
     * instead of charging another amount. Ignored for workspaces for work.
     */
    expectedTotal: z.number().int().min(1).optional(),
  })
  .refine((value) => Boolean(value.domain?.trim()) || (value.domains && value.domains.length > 0), {
    message: 'Provide at least one domain',
    path: ['domains'],
  });

export const abandonCheckoutInput = z.object({
  registrationIds: z.array(z.string().min(1)).min(1).max(20),
});

export const toggleAutoRenewInput = z.object({
  enabled: z.boolean(),
});

export const togglePrivacyInput = z.object({
  enabled: z.boolean(),
});

export const toggleLockInput = z.object({
  locked: z.boolean(),
});

export const completeRegistrationInput = z.object({
  contactInfo: z.record(z.string(), z.unknown()).optional(),
});

// ============================================================================
// Inferred input types
// ============================================================================

export type ListDomainsQuery = z.input<typeof listDomainsQuery>;
export type DomainSearchQuery = z.infer<typeof domainSearchQuery>;
export type DomainCheckInput = z.infer<typeof domainCheckInput>;
export type CreateDomainInput = z.infer<typeof createDomainSchema>;
export type UpdateDomainInput = z.infer<typeof updateDomainSchema>;
export type ExternalDomainInput = z.infer<typeof externalDomainSchema>;
export type CheckoutInput = z.infer<typeof checkoutInput>;
export type AbandonCheckoutInput = z.infer<typeof abandonCheckoutInput>;
export type ToggleAutoRenewInput = z.infer<typeof toggleAutoRenewInput>;
export type TogglePrivacyInput = z.infer<typeof togglePrivacyInput>;
export type ToggleLockInput = z.infer<typeof toggleLockInput>;
export type CompleteRegistrationInput = z.infer<typeof completeRegistrationInput>;

// ============================================================================
// Response types
// ============================================================================

/**
 * Domain search / availability result. Mirrors the legacy shape used by the
 * domain-availability-checker component, so call sites do not change.
 */
export interface DomainSearchResult {
  domain_name: string;
  suffix: string;
  /** 1 = available, 2 = unavailable */
  status: 1 | 2;
  premium: boolean;
  /** Final price in cents (CF at-cost + markup), before VAT unless `priceIncludesVat` */
  price: number | null;
  /** Set for private people (a Free, Personal, Duo or Family plan): prices include VAT. */
  priceIncludesVat?: true;
  /** A year's renewal in cents, including VAT. Only with `priceIncludesVat`. */
  renewalPrice?: number | null;
  currency: string | null;
  /** Same as domain_name — backwards compat alias */
  domain: string;
  available: boolean;
  /**
   * Why a domain is not available. `domain_unavailable` means taken;
   * `check_failed` must not render as already registered.
   */
  reason?: string;
}

export interface DomainDnsZone {
  id: string;
  name: string;
  status: string;
  provider: string;
  externalZoneId: string | null;
  externalNameservers: string[] | null;
  syncedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface Domain {
  id: string;
  name: string;
  tld: string;
  fullDomain: string;

  status: string;
  registrationStatus: string | null;

  registrar: string | null;
  externalRegistrarId: string | null;
  registrarStatus: string | null;
  registrarSyncedAt: string | null;
  workflowUrl: string | null;
  rtrRegistrantHandle: string | null;
  rtrProcessId: string | null;

  registeredAt: string | null;
  expiresAt: string | null;
  renewedAt: string | null;

  nameservers: string[] | null;
  customNameservers: boolean | null;
  nameserverVerified: boolean | null;
  nameserverVerificationPending: boolean | null;

  autoRenew: boolean | null;
  privacyProtection: boolean | null;
  locked: boolean | null;
  sslEnabled: boolean | null;
  emailForwardingEnabled: boolean | null;

  authCode: string | null;
  authCodeExpiresAt: string | null;

  registrantContact: Record<string, unknown> | null;
  adminContact: Record<string, unknown> | null;
  techContact: Record<string, unknown> | null;
  billingContact: Record<string, unknown> | null;

  notes: string | null;
  metadata: Record<string, unknown> | null;

  createdAt: string;
  updatedAt: string;

  dnsZone?: DomainDnsZone | null;

  /**
   * True while the domain is connected to WeldReach (a tenant `reach_domains`
   * row that is not disconnecting). Set on the list and detail responses. While
   * true, delete, auth-code and nameserver changes answer 409
   * DOMAIN_IN_USE_BY_WELDREACH.
   */
  usedByWeldReach?: boolean;

  /**
   * The TXT record that proves ownership of an external domain. Set on the
   * detail response while the domain still waits for it (no DNS zone
   * yet), so the user can pick the verification up again later.
   */
  verificationRecord?: DomainVerificationRecord | null;
}

export interface DomainVerificationRecord {
  name: string;
  type: 'TXT';
  value: string;
}

/** The TXT record an external domain must publish before WeldHost creates its zone. */
export function externalDomainVerificationRecord(
  fullDomain: string,
  token: string,
): DomainVerificationRecord {
  return {
    name: `_weldhost-verify.${fullDomain}`,
    type: 'TXT',
    value: `weldhost-verify=${token}`,
  };
}

/** `POST /domains/checkout`: a Mollie one-off payment (hosted checkout). */
export interface CheckoutResponse {
  /** The Mollie payment id. */
  checkoutSessionId: string | null;
  /** Mollie's hosted checkout page. */
  checkoutUrl: string | null;
  registrationIds: string[];
}

/**
 * `POST /domains/:id/renew`. `checkout`: the workspace has no Mollie mandate,
 * send the browser to `checkoutUrl`. `pending`: charged on the mandate, the
 * renewal lands once the payment clears. `renewed`: done.
 */
export type DomainRenewalOutcome = 'renewed' | 'pending' | 'checkout';

/** `GET /domains/:id/renewal-price`: what renewing for a year costs, in cents. */
export interface DomainRenewalPrice {
  /** Null for a domain WeldHost doesn't renew. */
  price: number | null;
  currency: string;
  /** True for private people, false for workspaces for work (before VAT). */
  priceIncludesVat: boolean;
}

/**
 * Where a connected host name's SSL certificate stands. `pending`: its DNS
 * isn't in place yet; `renewal_failed`: still valid, but not renewing.
 */
export type DomainCertificateStatus =
  | 'pending'
  | 'issuing'
  | 'active'
  | 'renewal_failed'
  | 'expired'
  | 'failed';

/** `GET /domains/:id/certificates`: a host name at or under the domain that an app is connected to. */
export interface DomainCertificate {
  hostname: string;
  /** The app's code, such as `weldforms`. */
  app: string;
  /** The page in the platform where the app manages this host name. */
  managePath: string;
  status: DomainCertificateStatus;
  /** Null before the first certificate, or when it can't be read. */
  expiresAt: string | null;
  renewsAt: string | null;
  /** Why it isn't active, in English, from the DNS check or the certificate authority. */
  error: string | null;
}

export type RenewDomainResponse = Domain & {
  renewal: DomainRenewalOutcome;
  checkoutUrl: string | null;
};

export interface DashboardStats {
  totalDomains: number;
  activeDomains: number;
  pendingDomains: number;
  expiredDomains: number;
  expiringSoon: number;
  sslEnabled: number;
  autoRenewEnabled: number;
}

export interface ChartDataPoint {
  date: string;
  registrations: number;
  renewals: number;
  expirations: number;
}

export interface DomainListResponse {
  domains: Domain[];
  pagination: {
    page: number;
    pageSize: number;
    total: number;
    totalPages: number;
  };
  stats: {
    total: number;
    active: number;
    pending: number;
    expired: number;
  };
}

export interface VerifyNameserversResponse {
  success: boolean;
  verified: boolean;
  requiredNameservers: string[];
  currentNameservers: string[];
  message: string;
}

export interface VerifyOwnershipResponse extends Domain {
  nameservers: string[];
  dnsZone: DomainDnsZone | null;
}

export interface RefreshZoneStatusResponse {
  zoneStatus: string;
  domainStatus: string;
  providerStatus: string | null;
  nameservers?: string[];
}

export interface AuthCodeResponse {
  success: boolean;
  authCode: string;
  expiresAt: string;
}

export interface RegistrationStatusResponse {
  registrationId: string;
  domainId: string | null;
  domainName: string;
  status: 'pending' | 'payment_complete' | 'registering' | 'completed' | 'failed';
  totalPrice: number | null;
  failureReason: string | null;
}

// ============================================================================
// Public registrar — never leak wholesale partners (Realtime Register / Cloudflare)
// ============================================================================

/**
 * Registrars WeldSuite operates. These must never appear in API responses or
 * the platform UI; customers see `PUBLIC_MANAGED_REGISTRAR` instead.
 */
export const MANAGED_DOMAIN_REGISTRARS = [
  'realtimeregister',
  'cloudflare',
  'WeldHost',
  'WeldSuite',
] as const;

/** Customer-facing registrar for domains registered through WeldSuite. */
export const PUBLIC_MANAGED_REGISTRAR = 'WeldSuite';

export function isManagedDomainRegistrar(
  registrar: string | null | undefined,
): boolean {
  if (!registrar) return true;
  return (MANAGED_DOMAIN_REGISTRARS as readonly string[]).includes(registrar);
}

/** True when the domain is brought in from an outside registrar (GoDaddy, …). */
export function isExternalDomainRegistrar(
  registrar: string | null | undefined,
): boolean {
  return !!registrar && !isManagedDomainRegistrar(registrar);
}

/**
 * Registrar string suitable for API responses and the UI.
 * Managed domains always resolve to "WeldSuite"; external names pass through.
 */
export function publicDomainRegistrar(
  registrar: string | null | undefined,
): string {
  return isManagedDomainRegistrar(registrar)
    ? PUBLIC_MANAGED_REGISTRAR
    : registrar!;
}

export function toPublicDomain<T extends { registrar?: string | null }>(row: T): T {
  return { ...row, registrar: publicDomainRegistrar(row.registrar) };
}

/**
 * Unpaid (or abandoned unpaid) checkout rows must not appear in My Domains.
 * `pending_payment` is the live unpaid Stripe session; `cancelled` + `failed`
 * is the legacy webhook path that used to mark expired sessions cancelled
 * instead of deleting them.
 */
export function isHiddenUnpaidDomain(row: {
  status?: string | null;
  registrationStatus?: string | null;
}): boolean {
  if (row.registrationStatus === 'pending_payment') return true;
  return row.status === 'cancelled' && row.registrationStatus === 'failed';
}
