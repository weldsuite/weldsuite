import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { en } from '@weldsuite/i18n/locales/en';
import { DomainExpiryNotice } from './domain-expiry-notice';

vi.mock('@/lib/i18n/provider', async () => {
  const { en: english } = await import('@weldsuite/i18n/locales/en');
  return { useI18n: () => ({ t: english, language: 'en' }) };
});

const td = en.host.domainDetail;
const past = { status: 'active', expiresAt: '2020-03-04T12:00:00Z' };
const future = { status: 'active', expiresAt: '2099-03-04T12:00:00Z' };

describe('DomainExpiryNotice', () => {
  it('says that the domain has expired and offers to renew it', () => {
    const onRenew = vi.fn();
    render(<DomainExpiryNotice domain={past} autoRenew onRenew={onRenew} />);
    expect(screen.getByText(td.expiredTitle)).toBeTruthy();
    expect(screen.getByText(td.expiredRenewDescription.replace('{date}', 'Mar 4, 2020'))).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: td.renewNow }));
    expect(onRenew).toHaveBeenCalled();
  });

  it('offers no button where the domain cannot be renewed', () => {
    render(<DomainExpiryNotice domain={past} autoRenew={false} />);
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('warns when auto-renewal is off, and stays quiet when it is on', () => {
    const { rerender, container } = render(<DomainExpiryNotice domain={future} autoRenew={false} />);
    expect(screen.getByText(td.autoRenewalDisabledTitle)).toBeTruthy();
    rerender(<DomainExpiryNotice domain={future} autoRenew />);
    expect(container.textContent).toBe('');
  });
});
