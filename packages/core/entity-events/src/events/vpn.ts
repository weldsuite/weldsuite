/**
 * WeldVPN entity events. They reach the whole workspace (activity, webhooks),
 * so they carry an office's name but never its addresses or who may reach it.
 */
export const VPN_ENTITY_EVENTS = {
  /** `updated`: its name or who may reach it changed. */
  vpn_office: ['created', 'updated', 'deleted'],
  /** `approved`: a computer, phone or gateway was let in; it joins right after. */
  vpn_device: ['approved', 'removed'],
} as const;
