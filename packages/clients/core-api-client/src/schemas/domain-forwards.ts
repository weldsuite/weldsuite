/**
 * Domain forwarding (Zod 4), powers /api/domain-forwards/*: a WeldHost domain,
 * or a name under it, that sends its visitors on to another address
 * (rust/modules/host/src/forwards.rs).
 */

import { z } from 'zod';

/** 301 (permanent) or 302 (temporary). */
export const forwardStatusCodeSchema = z.union([z.literal(301), z.literal(302)]);

export const createDomainForwardSchema = z.object({
  domainId: z.string().min(1).max(30),
  /** The domain itself or a name under it. */
  hostname: z.string().min(1).max(253),
  /** For the domain itself: `www.` forwards along. */
  includeWww: z.boolean().optional(),
  targetUrl: z.string().min(1).max(2048),
  statusCode: forwardStatusCodeSchema.optional(),
  /** The path and query of a visit go along to the target. */
  keepPath: z.boolean().optional(),
  /** Replaces the DNS records that point the address elsewhere now. */
  replaceRecords: z.boolean().optional(),
});

export const updateDomainForwardSchema = createDomainForwardSchema
  .pick({ targetUrl: true, statusCode: true, keepPath: true })
  .partial();

export type CreateDomainForwardInput = z.infer<typeof createDomainForwardSchema>;
export type UpdateDomainForwardInput = z.infer<typeof updateDomainForwardSchema>;

export type DomainForwardStatus = 'pending' | 'active' | 'failed';

export interface DomainForwardHost {
  hostname: string;
  status: DomainForwardStatus;
  sslStatus: string | null;
  /** The zone's records point the address at the redirect service. */
  dnsReady: boolean;
  lastError: string | null;
  lastCheckedAt: string | null;
}

export interface DomainForward {
  id: string;
  domainId: string;
  targetUrl: string;
  statusCode: 301 | 302;
  keepPath: boolean;
  status: DomainForwardStatus;
  hosts: DomainForwardHost[];
  createdAt: string;
  updatedAt: string;
}

/** A record a 409 `DNS_RECORDS_IN_THE_WAY` names (`error.details.records`). */
export interface DnsRecordInTheWay {
  type: string;
  name: string;
  value: string;
}
