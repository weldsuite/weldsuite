/**
 * WeldVPN: the contract of `/api/vpn` (rust/modules/vpn). Zod 4.
 *
 * An office is a network people reach from elsewhere, through a gateway inside
 * it. A device is a person's own computer. Nobody reaches an office until
 * someone who manages WeldVPN adds them to it.
 */

import { z } from 'zod';

/**
 * The code a computer shows while it waits, `ABCD-EFGH`. No I, O, 0 or 1, as
 * the server makes them.
 */
export const VPN_CODE_PATTERN = '[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}';

export interface VpnDevice {
  id: string;
  name: string;
  /** Its operating system, as the program reports it. */
  system: string;
  /** Its address on the VPN. */
  address: string;
  online: boolean;
  lastSeenAt: string;
  /** Whose it is; null for a gateway. */
  userId: string | null;
  /** The office it is a gateway of. */
  officeId: string | null;
}

/** An office the person may reach. */
export interface VpnOffice {
  id: string;
  name: string;
  /** The office network, `192.168.1.0/24`. */
  addresses: string;
  /** The same network under a second range, for people whose own network has the office's addresses. */
  secondAddresses: string;
  /** Its own addresses mean this office; false when another office the person sees has the same ones. */
  direct: boolean;
  /** One of its gateways is connected. */
  online: boolean;
}

/** An office as `vpn:manage` sees it. */
export interface ManagedVpnOffice extends VpnOffice {
  /** User ids of the people who may reach it. */
  people: string[];
  gateways: VpnDevice[];
}

export interface MyVpn {
  offices: VpnOffice[];
  devices: VpnDevice[];
}

/**
 * A private range from /16 to /30. The server has the last word; this is what
 * the form checks before it asks.
 */
const PRIVATE_RANGE = /^(?:10|192\.168|172\.(?:1[6-9]|2\d|3[01]))(?:\.(?:25[0-5]|2[0-4]\d|1?\d?\d)){2,3}\/(?:1[6-9]|2\d|30)$/;

export function isOfficeRange(text: string): boolean {
  const range = text.trim();
  return PRIVATE_RANGE.test(range) && range.split('.').length === 4;
}

export const createVpnOfficeSchema = z.object({
  name: z.string().trim().min(1).max(100),
  addresses: z.string().refine(isOfficeRange),
  people: z.array(z.string()).max(1000).optional(),
});
export type CreateVpnOfficeInput = z.infer<typeof createVpnOfficeSchema>;

/** The addresses don't change: remove the office and add it again. */
export const updateVpnOfficeSchema = createVpnOfficeSchema.omit({ addresses: true }).partial();
export type UpdateVpnOfficeInput = z.infer<typeof updateVpnOfficeSchema>;
