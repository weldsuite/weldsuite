import { describe, expect, it, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { en } from '@weldsuite/i18n/locales/en';
import type { VoipPhoneNumber } from '@/lib/api/domains/call-intelligence';
import { NumberAttentionSection, NumberStatusBadge } from './number-attention-section';

const t = en.settings.phoneNumbers.status;

function phone(overrides: Partial<VoipPhoneNumber> = {}): VoipPhoneNumber {
  return {
    id: 'num_1',
    provider: 'didww',
    phoneNumber: '+31201234567',
    countryCode: 'NL',
    status: 'active',
    createdAt: '2026-01-01T00:00:00Z',
    updatedAt: '2026-01-01T00:00:00Z',
    ...overrides,
  };
}

const notSubmitted = phone({ id: 'num_ns', phoneNumber: '+31200000001', status: 'pending', verificationStatus: null });
const awaiting = phone({ id: 'num_aw', phoneNumber: '+31200000002', status: 'pending', verificationStatus: 'pending' });
const rejected = phone({
  id: 'num_rj',
  phoneNumber: '+31200000003',
  status: 'pending',
  verificationStatus: 'rejected',
  verificationRejectReasons: ['Photo is blurry', 'Name mismatch'],
  verificationRejectComment: 'Send a clearer scan',
});
const ordering = phone({ id: 'num_or', phoneNumber: '+31200000004', status: 'ordering' });
const paused = phone({ id: 'num_pa', phoneNumber: '+31200000005', pausedAt: '2026-02-01T00:00:00Z' });

function renderSection(phoneNumbers: VoipPhoneNumber[], canManage = true) {
  const onFix = vi.fn();
  render(
    <NumberAttentionSection
      phoneNumbers={phoneNumbers}
      formatNumber={(p) => `number ${p.phoneNumber}`}
      onFix={onFix}
      canManage={canManage}
    />,
  );
  return { onFix };
}

function row(number: string): HTMLElement {
  const element = screen.getByText(`number ${number}`).closest('div.space-y-2');
  if (!(element instanceof HTMLElement)) throw new Error(`No row for ${number}`);
  return element;
}

describe('NumberStatusBadge', () => {
  it.each([
    ['not submitted', notSubmitted, t.notSubmitted],
    ['awaiting verification', awaiting, t.awaitingVerification],
    ['rejected', rejected, t.rejected],
    ['ordering', ordering, t.ordering],
    ['paused', paused, t.paused],
    ['active', phone(), t.active],
  ])('shows the %s badge', (_name, number, label) => {
    render(<NumberStatusBadge phone={number} />);
    expect(screen.getByText(label)).toBeInTheDocument();
  });

  it('shows nothing for a number that is neither on its way nor active', () => {
    const { container } = render(<NumberStatusBadge phone={phone({ status: 'suspended' })} />);
    expect(container).toBeEmptyDOMElement();
  });
});

describe('NumberAttentionSection', () => {
  it('renders nothing when no number needs the customer', () => {
    renderSection([phone(), phone({ id: 'num_2', status: 'suspended' })]);
    expect(screen.queryByRole('region')).not.toBeInTheDocument();
  });

  it('renders nothing for an empty list', () => {
    renderSection([]);
    expect(screen.queryByRole('region')).not.toBeInTheDocument();
  });

  it('lists only the numbers that need attention, with the formatted number', () => {
    renderSection([phone({ phoneNumber: '+31209999999' }), awaiting, ordering]);
    expect(screen.getByRole('region', { name: t.statusColumn })).toBeInTheDocument();
    expect(screen.getByText('number +31200000002')).toBeInTheDocument();
    expect(screen.getByText('number +31200000004')).toBeInTheDocument();
    expect(screen.queryByText('number +31209999999')).not.toBeInTheDocument();
  });

  it('shows a number whose verification was never sent, with Submit verification', async () => {
    const user = userEvent.setup();
    const { onFix } = renderSection([notSubmitted]);
    const section = row('+31200000001');
    expect(within(section).getByText(t.notSubmitted)).toBeInTheDocument();
    expect(within(section).getByText(t.notSubmittedHint)).toBeInTheDocument();

    await user.click(within(section).getByRole('button', { name: t.submitVerification }));
    expect(onFix).toHaveBeenCalledWith(notSubmitted);
  });

  it('shows a number awaiting verification with its hint and no button', () => {
    renderSection([awaiting]);
    const section = row('+31200000002');
    expect(within(section).getByText(t.awaitingVerification)).toBeInTheDocument();
    expect(within(section).getByText(t.awaitingHint)).toBeInTheDocument();
    expect(within(section).queryByRole('button')).not.toBeInTheDocument();
  });

  it('shows a rejected number with Fix and resubmit, the reasons and the comment', async () => {
    const user = userEvent.setup();
    const { onFix } = renderSection([rejected]);
    const section = row('+31200000003');

    expect(within(section).getByText(t.rejected)).toBeInTheDocument();
    expect(within(section).getByText(t.rejectReasons)).toBeInTheDocument();
    expect(within(section).getByText('Photo is blurry')).toBeInTheDocument();
    expect(within(section).getByText('Name mismatch')).toBeInTheDocument();
    expect(within(section).getByText('Send a clearer scan')).toBeInTheDocument();
    expect(within(section).queryByText(t.submitVerification)).not.toBeInTheDocument();

    await user.click(within(section).getByRole('button', { name: t.fixAndResubmit }));
    expect(onFix).toHaveBeenCalledWith(rejected);
  });

  it('shows only the comment of a rejection without reasons', () => {
    renderSection([phone({ ...rejected, verificationRejectReasons: null })]);
    const section = row('+31200000003');
    expect(within(section).getByText('Send a clearer scan')).toBeInTheDocument();
    expect(within(section).queryByText(t.rejectReasons)).not.toBeInTheDocument();
  });

  it('shows only the reasons of a rejection without a comment', () => {
    renderSection([phone({ ...rejected, verificationRejectComment: null })]);
    const section = row('+31200000003');
    expect(within(section).getByText('Photo is blurry')).toBeInTheDocument();
    expect(within(section).queryByText(`${t.rejectComment}:`)).not.toBeInTheDocument();
  });

  it('shows no detail for a rejection the carrier gave no reason for', () => {
    renderSection([phone({ ...rejected, verificationRejectReasons: [], verificationRejectComment: null })]);
    const section = row('+31200000003');
    expect(within(section).getByText(t.rejected)).toBeInTheDocument();
    expect(within(section).queryByText(t.rejectReasons)).not.toBeInTheDocument();
    expect(within(section).getByRole('button', { name: t.fixAndResubmit })).toBeInTheDocument();
  });

  it('shows a number being ordered with its hint and no button', () => {
    renderSection([ordering]);
    const section = row('+31200000004');
    expect(within(section).getByText(t.ordering)).toBeInTheDocument();
    expect(within(section).getByText(t.orderingHint)).toBeInTheDocument();
    expect(within(section).queryByRole('button')).not.toBeInTheDocument();
  });

  it('shows a paused number with its hint, even though it is active', () => {
    renderSection([paused]);
    const section = row('+31200000005');
    expect(within(section).getByText(t.paused)).toBeInTheDocument();
    expect(within(section).getByText(t.pausedHint)).toBeInTheDocument();
    expect(within(section).queryByText(t.active)).not.toBeInTheDocument();
    expect(within(section).queryByRole('button')).not.toBeInTheDocument();
  });

  it('hides the fix buttons from members who cannot manage telephony', () => {
    renderSection([notSubmitted, rejected], false);
    expect(screen.getByText('number +31200000001')).toBeInTheDocument();
    expect(screen.getByText('number +31200000003')).toBeInTheDocument();
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });
});
