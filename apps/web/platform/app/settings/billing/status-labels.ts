/**
 * Labels for the status codes the billing page gets from the payment provider
 * and the registrar. A code without a label is shown as words, never raw.
 */

interface InvoiceStatusStrings {
  draft: string;
  open: string;
  paid: string;
  pending: string;
  failed: string;
  void: string;
  uncollectible: string;
  refunded: string;
  canceled: string;
}

interface DomainStatusStrings {
  active: string;
  pending: string;
  expired: string;
  suspended: string;
  cancelled: string;
  pendingTransfer: string;
  pendingRegistration: string;
  pendingRenewal: string;
  failed: string;
}

/** `awaiting_payment` → "Awaiting payment", for a code this version doesn't know. */
function asWords(code: string): string {
  const words = code.replace(/[-_]+/g, ' ').trim();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

export function invoiceStatusLabel(status: string, strings: InvoiceStatusStrings): string {
  switch (status) {
    case 'draft':
    case 'open':
    case 'paid':
    case 'pending':
    case 'failed':
    case 'void':
    case 'uncollectible':
    case 'refunded':
    case 'canceled':
      return strings[status];
    case 'succeeded':
      return strings.paid;
    case 'cancelled':
      return strings.canceled;
    default:
      return asWords(status);
  }
}

export function domainStatusLabel(status: string, strings: DomainStatusStrings): string {
  switch (status) {
    case 'active':
    case 'pending':
    case 'expired':
    case 'suspended':
    case 'cancelled':
    case 'failed':
      return strings[status];
    case 'pending_transfer':
      return strings.pendingTransfer;
    case 'pending_registration':
      return strings.pendingRegistration;
    case 'pending_renewal':
      return strings.pendingRenewal;
    default:
      return asWords(status);
  }
}

const EXPIRING_SOON_MS = 30 * 24 * 60 * 60 * 1000;

/** Whether a domain has ended or ends within 30 days; null while it has longer to run. */
export function domainExpiry(expiresAt: string | null | undefined, now: number = Date.now()): 'expired' | 'soon' | null {
  if (!expiresAt) return null;
  const end = new Date(expiresAt).getTime();
  if (Number.isNaN(end)) return null;
  if (end < now) return 'expired';
  return end < now + EXPIRING_SOON_MS ? 'soon' : null;
}
