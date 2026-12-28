import { describe, expect, it } from 'vitest';
import { getTranslations } from '@/lib/i18n';
import { domainExpiry, domainStatusLabel, invoiceStatusLabel } from './status-labels';

const { invoiceStatuses, domainStatuses } = getTranslations('settings').billing;

describe('status labels on the billing page', () => {
  it('names the statuses of invoices, whatever the provider calls them', () => {
    expect(invoiceStatusLabel('paid', invoiceStatuses)).toBe('Paid');
    expect(invoiceStatusLabel('succeeded', invoiceStatuses)).toBe('Paid');
    expect(invoiceStatusLabel('cancelled', invoiceStatuses)).toBe(invoiceStatuses.canceled);
  });

  it('names the statuses of domains', () => {
    expect(domainStatusLabel('pending_transfer', domainStatuses)).toBe(domainStatuses.pendingTransfer);
  });

  it('writes a status it does not know as words', () => {
    expect(invoiceStatusLabel('awaiting_payment', invoiceStatuses)).toBe('Awaiting payment');
    expect(domainStatusLabel('client-hold', domainStatuses)).toBe('Client hold');
  });
});

describe('domainExpiry', () => {
  const now = Date.parse('2026-12-28T12:00:00Z');

  it('tells an ended domain from one that ends soon', () => {
    expect(domainExpiry('2026-12-01T00:00:00Z', now)).toBe('expired');
    expect(domainExpiry('2027-01-10T00:00:00Z', now)).toBe('soon');
    expect(domainExpiry('2027-12-01T00:00:00Z', now)).toBeNull();
  });

  it('says nothing without a readable date', () => {
    expect(domainExpiry(null, now)).toBeNull();
    expect(domainExpiry('soon', now)).toBeNull();
  });
});
