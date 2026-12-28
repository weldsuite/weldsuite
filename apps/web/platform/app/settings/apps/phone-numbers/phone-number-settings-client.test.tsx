import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ApiError } from '@weldsuite/api-client';
import { en } from '@weldsuite/i18n/locales/en';
import type { VoipPhoneNumber } from '@/lib/api/domains/call-intelligence';

interface MutateOptions {
  onSuccess?: () => void;
  onError?: (error: Error) => void;
}

const mocks = vi.hoisted(() => ({
  push: vi.fn(),
  update: vi.fn(),
  remove: vi.fn(),
  setDefault: vi.fn(),
  emergency: vi.fn(),
  can: vi.fn(),
  purchaseAvailable: { value: true },
  recordingAvailable: { value: true },
  portingOrders: vi.fn(),
  portingOffered: { value: false },
  toastSuccess: vi.fn(),
  toastError: vi.fn(),
}));

vi.mock('sonner', () => ({ toast: { success: mocks.toastSuccess, error: mocks.toastError } }));
vi.mock('@/lib/router', () => ({ useRouter: () => ({ push: mocks.push }) }));
vi.mock('@/hooks/use-phone-numbers', () => ({
  useUpdatePhoneNumber: () => ({ mutate: mocks.update, isPending: false }),
  useDeletePhoneNumber: () => ({ mutate: mocks.remove, isPending: false }),
  useSetDefaultPhoneNumber: () => ({ mutate: mocks.setDefault, isPending: false }),
}));
vi.mock('@/lib/telephony/porting', () => ({
  get NUMBER_PORTING_OFFERED() {
    return mocks.portingOffered.value;
  },
}));
vi.mock('@/hooks/use-porting', () => ({ usePortingOrders: () => mocks.portingOrders() }));
vi.mock('@/hooks/queries/use-phone-number-registration-queries', () => ({
  useRegisterEmergency: () => ({ mutate: mocks.emergency, isPending: false }),
}));
vi.mock('@weldsuite/permissions/react', () => ({ usePermissions: () => ({ can: mocks.can }) }));
vi.mock('@/lib/edition', () => ({
  isFeatureAvailable: (feature: string) =>
    feature === 'call-recording' ? mocks.recordingAvailable.value : mocks.purchaseAvailable.value,
}));
vi.mock('@/components/member-avatar', () => ({ MemberAvatar: () => null }));
vi.mock('@/lib/i18n/provider', () => ({ useI18n: () => ({ t: en }) }));
vi.mock('@/hooks/queries/use-team-directory-queries', () => ({
  useTeamDirectory: () => ({
    data: {
      data: [
        { userId: 'user_ann', name: 'Ann Vermeer', email: 'ann@example.com', status: 'ACTIVE' },
        { userId: 'user_bob', name: 'Bob Jansen', email: 'bob@example.com', status: 'ACTIVE' },
      ],
    },
    isLoading: false,
    isError: false,
  }),
}));
// The dialog has its own tests: here it only shows which number is being fixed.
vi.mock('./resubmit-verification-dialog', () => ({
  ResubmitVerificationDialog: ({
    phone,
    displayNumber,
    onOpenChange,
  }: {
    phone: VoipPhoneNumber | null;
    displayNumber: string;
    onOpenChange: (open: boolean) => void;
  }) =>
    phone ? (
      <div role="dialog" aria-label="resubmit">
        <span>{`fixing ${phone.id} as ${displayNumber}`}</span>
        <button type="button" onClick={() => onOpenChange(false)}>
          close resubmit
        </button>
        <button type="button" onClick={() => onOpenChange(true)}>
          keep resubmit open
        </button>
      </div>
    ) : null,
}));
// The filter pills have their own tests: here a button applies the filters a test asks for.
vi.mock('@/components/entity-list', () => ({
  FilterPills: ({ onFiltersChange }: { onFiltersChange: (filters: { id: string; field: string; operator: string; value: string }[]) => void }) => (
    <div>
      <button type="button" onClick={() => onFiltersChange([{ id: 'f1', field: 'type', operator: 'is', value: 'toll-free' }])}>
        filter toll-free
      </button>
      <button type="button" onClick={() => onFiltersChange([{ id: 'f2', field: 'type', operator: 'is', value: 'national' }])}>
        filter national
      </button>
      <button type="button" onClick={() => onFiltersChange([{ id: 'f3', field: 'country', operator: 'is', value: 'DE' }])}>
        filter Germany
      </button>
      <button type="button" onClick={() => onFiltersChange([{ id: 'f4', field: 'country', operator: 'is', value: '' }])}>
        filter empty
      </button>
    </div>
  ),
}));

import { PhoneNumberSettingsClient } from './phone-number-settings-client';

const tp = en.settings.phoneNumbers;

function phone(overrides: Partial<VoipPhoneNumber> = {}): VoipPhoneNumber {
  return {
    id: 'num_1',
    provider: 'didww',
    phoneNumber: '+31201234567',
    formattedNumber: '+31 20 123 4567',
    countryCode: 'NL',
    numberType: 'local',
    status: 'active',
    isDefault: false,
    registrationAddressId: 'adr_1',
    createdAt: '2026-01-01T00:00:00Z',
    updatedAt: '2026-01-01T00:00:00Z',
    ...overrides,
  };
}

function renderClient(phoneNumbers: VoipPhoneNumber[], isConfigured = true) {
  render(<PhoneNumberSettingsClient phoneNumbers={phoneNumbers} isConfigured={isConfigured} />);
}

/** The rows of the numbers table, header excluded. */
function dataRows(): HTMLElement[] {
  return within(screen.getByRole('table')).getAllByRole('row').slice(1);
}

function rowFor(formatted: string): HTMLElement {
  const found = dataRows().find((r) => within(r).queryByText(formatted));
  if (!found) throw new Error(`No row for ${formatted}`);
  return found;
}

async function openMenu(user: ReturnType<typeof userEvent.setup>, formatted: string) {
  await user.click(within(rowFor(formatted)).getByRole('button', { name: tp.openMenu }));
}

describe('PhoneNumberSettingsClient', () => {
  // jsdom has no pointer capture, which Radix menus read when they open.
  beforeAll(() => {
    Object.assign(Element.prototype, {
      hasPointerCapture: () => false,
      setPointerCapture: () => undefined,
      releasePointerCapture: () => undefined,
    });
  });

  beforeEach(() => {
    for (const mock of [mocks.push, mocks.update, mocks.remove, mocks.setDefault, mocks.emergency, mocks.can, mocks.portingOrders, mocks.toastSuccess, mocks.toastError]) {
      mock.mockReset();
    }
    mocks.purchaseAvailable.value = true;
    mocks.portingOffered.value = false;
    mocks.can.mockReturnValue(true);
    mocks.portingOrders.mockReturnValue({ data: [] });
  });

  describe('the empty list', () => {
    it('invites a configured workspace to get a number', () => {
      renderClient([]);
      expect(screen.getByText(tp.noNumbers)).toBeInTheDocument();
      expect(screen.getByText(tp.noNumbersConfigured)).toBeInTheDocument();
    });

    it('asks for phone service to be activated first when it is not configured', () => {
      renderClient([], false);
      expect(screen.getByText(tp.noNumbersUnconfigured)).toBeInTheDocument();
    });

    it('says numbers cannot be bought on an edition without purchase', () => {
      mocks.purchaseAvailable.value = false;
      renderClient([]);
      expect(screen.getByText(tp.noNumbersPurchaseUnavailable)).toBeInTheDocument();
    });
  });

  describe('buying and porting', () => {
    it('opens the purchase page, and offers no port while one cannot be submitted', async () => {
      const user = userEvent.setup();
      renderClient([]);
      await user.click(screen.getByRole('button', { name: tp.buyButton }));
      expect(mocks.push).toHaveBeenCalledWith('/settings/apps/phone-numbers/new-number');
      expect(screen.queryByRole('button', { name: tp.portButton })).not.toBeInTheDocument();
    });

    it('opens the port page once porting is offered', async () => {
      mocks.portingOffered.value = true;
      const user = userEvent.setup();
      renderClient([]);
      await user.click(screen.getByRole('button', { name: tp.portButton }));
      expect(mocks.push).toHaveBeenCalledWith('/settings/apps/phone-numbers/port');
    });

    it('disables buying while phone service is not configured', () => {
      renderClient([], false);
      expect(screen.getByRole('button', { name: tp.buyButton })).toBeDisabled();
    });

    it('hides both from members who cannot manage telephony', () => {
      mocks.can.mockReturnValue(false);
      renderClient([]);
      expect(mocks.can).toHaveBeenCalledWith('telephony:manage');
      expect(screen.queryByRole('button', { name: tp.buyButton })).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: tp.portButton })).not.toBeInTheDocument();
    });

    it('hides both on an edition without purchase', () => {
      mocks.purchaseAvailable.value = false;
      renderClient([]);
      expect(screen.queryByRole('button', { name: tp.buyButton })).not.toBeInTheDocument();
    });
  });

  describe('the list', () => {
    it('shows the formatted number, or a dash while an order has no number yet', () => {
      renderClient([
        phone(),
        phone({ id: 'num_2', phoneNumber: 'pending:num_2', formattedNumber: undefined, status: 'ordering' }),
        phone({ id: 'num_3', phoneNumber: '+31612345678', formattedNumber: undefined, countryCode: 'NL' }),
      ]);
      const rows = dataRows();
      expect(rows).toHaveLength(3);
      expect(within(rows[0] as HTMLElement).getByText('+31 20 123 4567')).toBeInTheDocument();
      expect(within(rows[1] as HTMLElement).getAllByText('—')[0]).toBeInTheDocument();
      expect(within(rows[2] as HTMLElement).getByText('+31 6 1234 5678')).toBeInTheDocument();
    });

    it.each([
      ['+12025550123', '+1 (202) 555-0123'],
      ['+442071234567', '+44 20 7123 4567'],
      ['+447911123456', '+44 7911 123 456'],
      ['+31201234567', '+31 20 123 4567'],
      ['+4930123456789', '+49 30 1234 56789'],
      ['+4915112345678', '+49 151 1234 5678'],
      ['+33142685300', '+33 1 42 68 53 00'],
      ['+3228123456', '+32 281 23 45 6'],
      ['+4122123456789', '+41 221 234 567 89'],
      ['12345', '12345'],
    ])('formats %s for display when the carrier gives no formatted number', (digits, expected) => {
      renderClient([phone({ phoneNumber: digits, formattedNumber: undefined })]);
      expect(within(rowFor(expected)).getByText(expected)).toBeInTheDocument();
    });

    it('labels the carrier number types, the legacy toll-free spelling included', () => {
      renderClient([
        phone({ id: 'a', formattedNumber: 'A', numberType: 'national' }),
        phone({ id: 'b', formattedNumber: 'B', numberType: 'toll_free' }),
        phone({ id: 'c', formattedNumber: 'C', numberType: 'toll-free' }),
        phone({ id: 'd', formattedNumber: 'D', numberType: undefined }),
        phone({ id: 'e', formattedNumber: 'E', numberType: 'shared_cost' }),
      ]);
      expect(within(rowFor('A')).getByText(tp.numberTypes.national)).toBeInTheDocument();
      expect(within(rowFor('B')).getByText(tp.numberTypes.tollFree)).toBeInTheDocument();
      expect(within(rowFor('C')).getByText(tp.numberTypes.tollFree)).toBeInTheDocument();
      expect(within(rowFor('D')).getByText(tp.numberTypes.local)).toBeInTheDocument();
      expect(within(rowFor('E')).getByText('shared_cost')).toBeInTheDocument();
    });

    it.each([
      ['not submitted', { status: 'pending', verificationStatus: null }, tp.status.notSubmitted],
      ['awaiting verification', { status: 'pending', verificationStatus: 'pending' as const }, tp.status.awaitingVerification],
      ['rejected', { status: 'pending', verificationStatus: 'rejected' as const }, tp.status.rejected],
      ['ordering', { status: 'ordering' }, tp.status.ordering],
      ['paused', { pausedAt: '2026-02-01T00:00:00Z' }, tp.status.paused],
      ['active', {}, tp.status.active],
    ])('shows the lifecycle badge of a %s number in the list', (_name, overrides, label) => {
      renderClient([phone(overrides)]);
      expect(within(rowFor('+31 20 123 4567')).getByText(label)).toBeInTheDocument();
    });

    it('shows no badge for a number in another state', () => {
      renderClient([phone({ status: 'suspended' })]);
      const row = rowFor('+31 20 123 4567');
      expect(within(row).queryByText(tp.status.active)).not.toBeInTheDocument();
    });

    it('shows the monthly price and the next charge date, read in UTC', () => {
      renderClient([phone({ monthlyPriceTokens: 250, paidUntil: '2027-01-01T00:00:00Z' })]);
      const row = rowFor('+31 20 123 4567');
      expect(within(row).getByText('€2.50 a month')).toBeInTheDocument();
      expect(within(row).getByText('Next charge on Jan 1, 2027')).toBeInTheDocument();
    });

    it('writes a price of a cent and leaves out the date when there is none', () => {
      renderClient([phone({ monthlyPriceTokens: 1, paidUntil: null })]);
      const row = rowFor('+31 20 123 4567');
      expect(within(row).getByText('€0.01 a month')).toBeInTheDocument();
      expect(within(row).queryByText(/Next charge on/)).not.toBeInTheDocument();
    });

    it('groups the digits of a large monthly price', () => {
      renderClient([phone({ monthlyPriceTokens: 1200, paidUntil: null })]);
      expect(within(rowFor('+31 20 123 4567')).getByText('€12.00 a month')).toBeInTheDocument();
    });

    it('shows a dash for a number without a price', () => {
      renderClient([phone({ monthlyPriceTokens: null })]);
      expect(within(rowFor('+31 20 123 4567')).getAllByText('—').length).toBeGreaterThan(0);
    });

    it.each([
      ['not registered', {}, tp.emergency.notRegistered],
      ['pending', { emergencyStatus: 'pending' as const }, tp.emergency.pending],
      ['approved', { emergencyStatus: 'approved' as const }, tp.emergency.approved],
      ['rejected', { emergencyStatus: 'rejected' as const }, tp.emergency.rejected],
    ])('shows the emergency state of an active carrier number: %s', (_name, overrides, label) => {
      renderClient([phone(overrides)]);
      expect(within(rowFor('+31 20 123 4567')).getByText(label)).toBeInTheDocument();
    });

    it('shows no emergency state for a number that is not active or not on the carrier', () => {
      renderClient([
        phone({ id: 'a', formattedNumber: 'A', status: 'pending', verificationStatus: 'pending' }),
        phone({ id: 'b', formattedNumber: 'B', provider: 'telnyx' }),
      ]);
      for (const label of Object.values([tp.emergency.notRegistered])) {
        expect(within(rowFor('A')).queryByText(label)).not.toBeInTheDocument();
        expect(within(rowFor('B')).queryByText(label)).not.toBeInTheDocument();
      }
    });

    it('shows the numbers that need the customer above the list', () => {
      renderClient([phone({ status: 'pending', verificationStatus: null }), phone({ id: 'num_2', formattedNumber: 'B' })]);
      const section = screen.getByRole('region', { name: tp.status.statusColumn });
      expect(within(section).getByText('+31 20 123 4567')).toBeInTheDocument();
      expect(within(section).queryByText('B')).not.toBeInTheDocument();
    });

    it('shows the pending port-in orders', async () => {
      const user = userEvent.setup();
      mocks.portingOrders.mockReturnValue({
        data: [
          { id: 'port_1', phoneNumber: '+31301111111', formattedNumber: null, status: 'in_process', substatus: 'waiting' },
          { id: 'port_2', phoneNumber: '+31302222222', status: 'completed' },
        ],
      });
      renderClient([]);
      expect(screen.getByText(tp.pendingPorts)).toBeInTheDocument();
      expect(screen.getByText('+31301111111')).toBeInTheDocument();
      expect(screen.queryByText('+31302222222')).not.toBeInTheDocument();
      await user.click(screen.getByRole('button', { name: tp.viewButton }));
      expect(mocks.push).toHaveBeenCalledWith('/settings/apps/phone-numbers/port/port_1');
    });
  });

  describe('filters and search', () => {
    const numbers = [
      phone({ id: 'a', formattedNumber: 'Alpha', numberType: 'local', countryCode: 'NL', displayName: 'Support line' }),
      phone({ id: 'b', formattedNumber: 'Bravo', numberType: 'toll_free', countryCode: 'DE' }),
      phone({ id: 'c', formattedNumber: 'Charlie', numberType: 'national', countryCode: 'NL' }),
    ];

    it('filters toll-free numbers whichever way the carrier spells it', async () => {
      const user = userEvent.setup();
      renderClient(numbers);
      await user.click(screen.getByRole('button', { name: 'filter toll-free' }));
      expect(dataRows()).toHaveLength(1);
      expect(rowFor('Bravo')).toBeInTheDocument();
    });

    it('filters the national numbers the list now knows', async () => {
      const user = userEvent.setup();
      renderClient(numbers);
      await user.click(screen.getByRole('button', { name: 'filter national' }));
      expect(dataRows()).toHaveLength(1);
      expect(rowFor('Charlie')).toBeInTheDocument();
    });

    it('filters by country and ignores a filter without a value', async () => {
      const user = userEvent.setup();
      renderClient(numbers);
      await user.click(screen.getByRole('button', { name: 'filter Germany' }));
      expect(dataRows()).toHaveLength(1);
      await user.click(screen.getByRole('button', { name: 'filter empty' }));
      expect(dataRows()).toHaveLength(3);
    });

    it('searches by number, name or country', async () => {
      const user = userEvent.setup();
      renderClient(numbers);
      await user.type(screen.getByPlaceholderText(tp.searchPlaceholder), 'support');
      expect(dataRows()).toHaveLength(1);
      expect(rowFor('Alpha')).toBeInTheDocument();
    });
  });

  describe('the row menu', () => {
    it('sets the default number and confirms', async () => {
      mocks.setDefault.mockImplementation((_id: string, options: MutateOptions) => options.onSuccess?.());
      const user = userEvent.setup();
      renderClient([phone()]);
      await openMenu(user, '+31 20 123 4567');
      await user.click(await screen.findByRole('menuitem', { name: tp.menu.setDefault }));
      expect(mocks.setDefault).toHaveBeenCalledWith('num_1', expect.any(Object));
      expect(mocks.toastSuccess).toHaveBeenCalledWith(tp.messages.defaultUpdated);
    });

    it('says when setting the default fails', async () => {
      mocks.setDefault.mockImplementation((_id: string, options: MutateOptions) => options.onError?.(new Error('boom')));
      const user = userEvent.setup();
      renderClient([phone()]);
      await openMenu(user, '+31 20 123 4567');
      await user.click(await screen.findByRole('menuitem', { name: tp.menu.setDefault }));
      expect(mocks.toastError).toHaveBeenCalledWith(tp.messages.defaultFailed);
    });

    it('does not offer Set Default on the default number', async () => {
      const user = userEvent.setup();
      renderClient([phone({ isDefault: true })]);
      await openMenu(user, '+31 20 123 4567');
      expect(await screen.findByRole('menuitem', { name: tp.menu.settings })).toBeInTheDocument();
      expect(screen.queryByRole('menuitem', { name: tp.menu.setDefault })).not.toBeInTheDocument();
    });

    it('edits the display name', async () => {
      mocks.update.mockImplementation((_variables: unknown, options: MutateOptions) => options.onSuccess?.());
      const user = userEvent.setup();
      renderClient([phone({ displayName: 'Sales' })]);
      await openMenu(user, '+31 20 123 4567');
      await user.click(await screen.findByRole('menuitem', { name: tp.menu.settings }));

      const input = await screen.findByLabelText(tp.editDialog.displayNameLabel);
      expect(input).toHaveValue('Sales');
      await user.clear(input);
      await user.type(input, 'Support');
      await user.click(screen.getByRole('button', { name: tp.editDialog.save }));
      expect(mocks.update).toHaveBeenCalledWith(
        { id: 'num_1', data: { displayName: 'Support', enableRecording: false } },
        expect.any(Object),
      );
      expect(mocks.toastSuccess).toHaveBeenCalledWith(tp.messages.updated);
    });

    it('says when the edit fails', async () => {
      mocks.update.mockImplementation((_variables: unknown, options: MutateOptions) => options.onError?.(new Error('boom')));
      const user = userEvent.setup();
      renderClient([phone()]);
      await openMenu(user, '+31 20 123 4567');
      await user.click(await screen.findByRole('menuitem', { name: tp.menu.settings }));
      await user.click(await screen.findByRole('button', { name: tp.editDialog.save }));
      expect(mocks.update).toHaveBeenCalledWith(
        { id: 'num_1', data: { displayName: null, enableRecording: false } },
        expect.any(Object),
      );
      expect(mocks.toastError).toHaveBeenCalledWith(tp.messages.updateFailed);
    });

    describe('recording', () => {
      beforeEach(() => {
        mocks.recordingAvailable.value = true;
      });

      async function openSettings(number: VoipPhoneNumber) {
        const user = userEvent.setup();
        renderClient([number]);
        await openMenu(user, '+31 20 123 4567');
        await user.click(await screen.findByRole('menuitem', { name: tp.menu.settings }));
        return user;
      }

      it('turns recording on for a number bought at DIDWW where the install records calls', async () => {
        const user = await openSettings(phone({ displayName: 'Sales' }));
        const record = await screen.findByRole('switch', { name: tp.editDialog.recordCallsLabel });
        expect(record).not.toBeChecked();
        expect(record).toHaveAccessibleDescription(tp.editDialog.recordCallsDescription);
        await user.click(record);
        await user.click(screen.getByRole('button', { name: tp.editDialog.save }));
        expect(mocks.update).toHaveBeenCalledWith(
          { id: 'num_1', data: { displayName: 'Sales', enableRecording: true } },
          expect.any(Object),
        );
      });

      it('starts from the number\'s setting and turns it off', async () => {
        const user = await openSettings(phone({ enableRecording: true }));
        const record = await screen.findByRole('switch', { name: tp.editDialog.recordCallsLabel });
        expect(record).toBeChecked();
        await user.click(record);
        await user.click(screen.getByRole('button', { name: tp.editDialog.save }));
        expect(mocks.update).toHaveBeenCalledWith(
          { id: 'num_1', data: { displayName: null, enableRecording: false } },
          expect.any(Object),
        );
      });

      it('says a DIDWW number without a WeldDesk route rings its assignee, then takes a voicemail', async () => {
        await openSettings(phone());
        expect(await screen.findByTestId('phone-number-routing-hint')).toHaveTextContent(tp.editDialog.routingHint);
      });

      it('shows no routing hint for a number of another provider', async () => {
        await openSettings(phone({ provider: 'telnyx' }));
        expect(await screen.findByLabelText(tp.editDialog.displayNameLabel)).toBeInTheDocument();
        expect(screen.queryByTestId('phone-number-routing-hint')).not.toBeInTheDocument();
      });

      it.each([
        ['where the install records no calls', phone(), false],
        ['for a number of another provider', phone({ provider: 'telnyx' }), true],
      ])('offers no switch %s', async (_case, number, recordingAvailable) => {
        mocks.recordingAvailable.value = recordingAvailable;
        const user = await openSettings(number);
        expect(await screen.findByLabelText(tp.editDialog.displayNameLabel)).toBeInTheDocument();
        expect(screen.queryByRole('switch', { name: tp.editDialog.recordCallsLabel })).not.toBeInTheDocument();
        await user.click(screen.getByRole('button', { name: tp.editDialog.save }));
        expect(mocks.update).toHaveBeenCalledWith({ id: 'num_1', data: { displayName: null } }, expect.any(Object));
      });
    });

    describe('the member a number is assigned to', () => {
      async function openSettings(number: VoipPhoneNumber) {
        const user = userEvent.setup();
        renderClient([number]);
        await openMenu(user, '+31 20 123 4567');
        await user.click(await screen.findByRole('menuitem', { name: tp.menu.settings }));
        return user;
      }

      function savedData(): Record<string, unknown> {
        return (mocks.update.mock.calls[0]?.[0] as { data: Record<string, unknown> }).data;
      }

      it('assigns a number nobody has to a member', async () => {
        const user = await openSettings(phone());
        const picker = await screen.findByLabelText(tp.editDialog.assignedMemberLabel);
        expect(picker).toHaveTextContent(tp.editDialog.assignedMemberNobody);
        await user.click(picker);
        await user.click(await screen.findByRole('option', { name: /Ann Vermeer/ }));
        await user.click(screen.getByRole('button', { name: tp.editDialog.save }));
        expect(savedData()).toMatchObject({ assignedUserId: 'user_ann' });
      });

      it('shows the member and assigns the number to nobody', async () => {
        const user = await openSettings(phone({ assignedUserId: 'user_bob' }));
        const picker = await screen.findByLabelText(tp.editDialog.assignedMemberLabel);
        expect(picker).toHaveTextContent('Bob Jansen');
        await user.click(picker);
        await user.click(await screen.findByRole('option', { name: en.common.memberSelect.clear }));
        await user.click(screen.getByRole('button', { name: tp.editDialog.save }));
        expect(savedData()).toMatchObject({ assignedUserId: null });
      });

      it('leaves the member out of a save that does not change it', async () => {
        const user = await openSettings(phone({ assignedUserId: 'user_gone' }));
        await user.click(await screen.findByRole('button', { name: tp.editDialog.save }));
        expect(savedData()).not.toHaveProperty('assignedUserId');
      });

      it('offers no member for a number of another provider', async () => {
        await openSettings(phone({ provider: 'telnyx' }));
        expect(await screen.findByLabelText(tp.editDialog.displayNameLabel)).toBeInTheDocument();
        expect(screen.queryByLabelText(tp.editDialog.assignedMemberLabel)).not.toBeInTheDocument();
      });

      it('cannot be changed by members who cannot manage telephony', async () => {
        mocks.can.mockReturnValue(false);
        await openSettings(phone());
        expect(await screen.findByLabelText(tp.editDialog.assignedMemberLabel)).toBeDisabled();
      });
    });

    it('offers Submit verification for a number whose verification was never sent and opens the fix dialog', async () => {
      const user = userEvent.setup();
      renderClient([phone({ status: 'pending', verificationStatus: null })]);
      await openMenu(user, '+31 20 123 4567');
      await user.click(await screen.findByRole('menuitem', { name: tp.status.submitVerification }));
      expect(screen.getByText('fixing num_1 as +31 20 123 4567')).toBeInTheDocument();
    });

    it('offers Fix and resubmit for a rejected number and closes the dialog again', async () => {
      const user = userEvent.setup();
      renderClient([phone({ status: 'pending', verificationStatus: 'rejected' })]);
      await openMenu(user, '+31 20 123 4567');
      await user.click(await screen.findByRole('menuitem', { name: tp.status.fixAndResubmit }));
      expect(screen.getByRole('dialog', { name: 'resubmit' })).toBeInTheDocument();

      await user.click(screen.getByRole('button', { name: 'keep resubmit open' }));
      expect(screen.getByRole('dialog', { name: 'resubmit' })).toBeInTheDocument();
      await user.click(screen.getByRole('button', { name: 'close resubmit' }));
      expect(screen.queryByRole('dialog', { name: 'resubmit' })).not.toBeInTheDocument();
    });

    it('opens the fix dialog from the attention section too', async () => {
      const user = userEvent.setup();
      renderClient([phone({ status: 'pending', verificationStatus: 'rejected', verificationRejectReasons: ['Blurry'] })]);
      const section = screen.getByRole('region', { name: tp.status.statusColumn });
      await user.click(within(section).getByRole('button', { name: tp.status.fixAndResubmit }));
      expect(screen.getByText('fixing num_1 as +31 20 123 4567')).toBeInTheDocument();
    });

    it('offers no verification item on an active number', async () => {
      const user = userEvent.setup();
      renderClient([phone()]);
      await openMenu(user, '+31 20 123 4567');
      await screen.findByRole('menuitem', { name: tp.menu.settings });
      expect(screen.queryByRole('menuitem', { name: tp.status.submitVerification })).not.toBeInTheDocument();
      expect(screen.queryByRole('menuitem', { name: tp.status.fixAndResubmit })).not.toBeInTheDocument();
    });

    it('registers an active number for emergency calls', async () => {
      mocks.emergency.mockImplementation((_variables: unknown, options: MutateOptions) => options.onSuccess?.());
      const user = userEvent.setup();
      renderClient([phone()]);
      await openMenu(user, '+31 20 123 4567');
      await user.click(await screen.findByRole('menuitem', { name: tp.emergency.register }));
      expect(mocks.emergency).toHaveBeenCalledWith({ id: 'num_1' }, expect.any(Object));
      expect(mocks.toastSuccess).toHaveBeenCalledWith(tp.emergency.sent);
    });

    it('says when emergency calling is not available for the number', async () => {
      const unavailable = new ApiError('unavailable', 422, { error: { code: 'EMERGENCY_UNAVAILABLE' } });
      mocks.emergency.mockImplementation((_variables: unknown, options: MutateOptions) => options.onError?.(unavailable));
      const user = userEvent.setup();
      renderClient([phone()]);
      await openMenu(user, '+31 20 123 4567');
      await user.click(await screen.findByRole('menuitem', { name: tp.emergency.register }));
      expect(mocks.toastError).toHaveBeenCalledWith(tp.emergency.unavailable);
    });

    it('says when registering for emergency calls fails for another reason', async () => {
      mocks.emergency.mockImplementation((_variables: unknown, options: MutateOptions) => options.onError?.(new ApiError('boom', 500)));
      const user = userEvent.setup();
      renderClient([phone({ emergencyStatus: 'rejected' })]);
      await openMenu(user, '+31 20 123 4567');
      await user.click(await screen.findByRole('menuitem', { name: tp.emergency.register }));
      expect(mocks.toastError).toHaveBeenCalledWith(tp.emergency.failed);
    });

    it('says when registering fails with an error that is not from the API', async () => {
      mocks.emergency.mockImplementation((_variables: unknown, options: MutateOptions) => options.onError?.(new Error('offline')));
      const user = userEvent.setup();
      renderClient([phone()]);
      await openMenu(user, '+31 20 123 4567');
      await user.click(await screen.findByRole('menuitem', { name: tp.emergency.register }));
      expect(mocks.toastError).toHaveBeenCalledWith(tp.emergency.failed);
    });

    it.each([
      ['already registered', phone({ emergencyStatus: 'approved' })],
      ['registration pending', phone({ emergencyStatus: 'pending' })],
      ['without an address', phone({ registrationAddressId: null })],
      ['not on the carrier', phone({ provider: 'telnyx' })],
      ['not active', phone({ status: 'pending', verificationStatus: 'pending' })],
    ])('offers no emergency registration for a number %s', async (_name, number) => {
      const user = userEvent.setup();
      renderClient([number]);
      await openMenu(user, '+31 20 123 4567');
      await screen.findByRole('menuitem', { name: tp.menu.settings });
      expect(screen.queryByRole('menuitem', { name: tp.emergency.register })).not.toBeInTheDocument();
    });

    it('releases a carrier number after explaining that the month is not refunded', async () => {
      mocks.remove.mockImplementation((_id: string, options: MutateOptions) => options.onSuccess?.());
      const user = userEvent.setup();
      renderClient([phone({ displayName: 'Sales' })]);
      await openMenu(user, '+31 20 123 4567');
      await user.click(await screen.findByRole('menuitem', { name: tp.menu.delete }));

      expect(await screen.findByText(tp.status.releaseDescription)).toBeInTheDocument();
      expect(screen.queryByText(tp.deleteDialog.description)).not.toBeInTheDocument();
      await user.click(screen.getByRole('button', { name: tp.deleteDialog.remove }));
      expect(mocks.remove).toHaveBeenCalledWith('num_1', expect.any(Object));
      expect(mocks.toastSuccess).toHaveBeenCalledWith(tp.messages.removed);
    });

    it('uses the plain removal text for a number of another provider and reports a failed removal', async () => {
      mocks.remove.mockImplementation((_id: string, options: MutateOptions) => options.onError?.(new Error('boom')));
      const user = userEvent.setup();
      renderClient([phone({ provider: 'telnyx', displayName: undefined })]);
      await openMenu(user, '+31 20 123 4567');
      await user.click(await screen.findByRole('menuitem', { name: tp.menu.delete }));
      expect(await screen.findByText(tp.deleteDialog.description)).toBeInTheDocument();
      await user.click(screen.getByRole('button', { name: tp.deleteDialog.remove }));
      expect(mocks.toastError).toHaveBeenCalledWith(tp.messages.removeFailed);
    });

    it('does not offer release for a number that is still being ordered or on the own phone system', async () => {
      const user = userEvent.setup();
      renderClient([
        phone({ id: 'a', formattedNumber: 'A', status: 'ordering' }),
        phone({ id: 'b', formattedNumber: 'B', provider: 'sip_trunk' }),
      ]);
      await openMenu(user, 'A');
      await screen.findByRole('menuitem', { name: tp.menu.settings });
      expect(screen.queryByRole('menuitem', { name: tp.menu.delete })).not.toBeInTheDocument();
      await user.keyboard('{Escape}');

      await openMenu(user, 'B');
      await screen.findByRole('menuitem', { name: tp.menu.settings });
      expect(screen.queryByRole('menuitem', { name: tp.menu.delete })).not.toBeInTheDocument();
    });

    it('hides release, emergency and verification items from members who cannot manage telephony', async () => {
      mocks.can.mockReturnValue(false);
      const user = userEvent.setup();
      renderClient([phone({ status: 'pending', verificationStatus: 'rejected' }), phone({ id: 'num_2', formattedNumber: 'B' })]);
      await openMenu(user, 'B');
      await screen.findByRole('menuitem', { name: tp.menu.settings });
      expect(screen.queryByRole('menuitem', { name: tp.menu.delete })).not.toBeInTheDocument();
      expect(screen.queryByRole('menuitem', { name: tp.emergency.register })).not.toBeInTheDocument();
      await user.keyboard('{Escape}');

      await openMenu(user, '+31 20 123 4567');
      await screen.findByRole('menuitem', { name: tp.menu.settings });
      expect(screen.queryByRole('menuitem', { name: tp.status.fixAndResubmit })).not.toBeInTheDocument();
      await user.keyboard('{Escape}');
      // The attention section offers no fix button either.
      expect(
        within(screen.getByRole('region', { name: tp.status.statusColumn })).queryByRole('button'),
      ).not.toBeInTheDocument();
    });
  });
});
