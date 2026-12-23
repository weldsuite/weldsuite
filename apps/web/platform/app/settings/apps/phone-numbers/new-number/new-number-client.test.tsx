import type { AnchorHTMLAttributes } from 'react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ApiError } from '@weldsuite/api-client';
import type { AutoTopUpSettings } from '@weldsuite/app-api-client/schemas/credits';
import type {
  CoverageCity,
  NumberBilling,
  NumberGroup,
  NumberSearchResult,
  RegistrationCheck,
  RegistrationRequirement,
} from '@weldsuite/app-api-client/schemas/phone-number-registration';
import { en } from '@weldsuite/i18n/locales/en';

const mocks = vi.hoisted(() => ({
  can: vi.fn(),
  push: vi.fn(),
  toastSuccess: vi.fn(),
  toastError: vi.fn(),
  toastInfo: vi.fn(),
  search: vi.fn(),
  searchAgain: vi.fn(),
  reserve: vi.fn(),
  reserveAsync: vi.fn(),
  buyAsync: vi.fn(),
  buyCreditsAsync: vi.fn(),
  autoTopUpAsync: vi.fn(),
  state: {
    /** What each search finds, by its filters; nothing while it is undefined. */
    found: (() => undefined) as (filters: { country: string; numberType: string; cityId?: string }) => unknown,
    searchPending: false,
    searchFailed: false,
    settingsPending: false,
    reservePending: false,
    buyPending: false,
    requirement: null as unknown,
    requirementError: false,
    requirementId: null as string | null,
    balance: undefined as unknown,
    autoTopUp: undefined as unknown,
    workspaceCountry: undefined as string | undefined,
    docsComplete: true,
    onetimeId: undefined as string | undefined,
  },
}));

vi.mock('sonner', () => ({
  toast: { success: mocks.toastSuccess, error: mocks.toastError, info: mocks.toastInfo },
}));
vi.mock('@/lib/i18n', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/i18n')>()),
  getLocale: () => 'en',
}));
vi.mock('@weldsuite/i18n/client', () => ({ useTranslations: () => (key: string) => key }));
vi.mock('@/lib/i18n/provider', async () => {
  const { en: english } = await import('@weldsuite/i18n/locales/en');
  const { interpolate } = await import('@weldsuite/i18n/provider');
  return { useI18n: () => ({ t: english, language: 'en', format: interpolate }) };
});
vi.mock('@weldsuite/permissions/react', () => ({ usePermissions: () => ({ can: mocks.can }) }));
vi.mock('@/lib/router', () => ({
  useRouter: () => ({ push: mocks.push }),
  Link: ({ href, children, ...rest }: AnchorHTMLAttributes<HTMLAnchorElement>) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));
vi.mock('@/hooks/queries/use-settings-queries', () => ({
  useWorkspaceSettings: () => ({
    data: mocks.state.settingsPending ? undefined : { data: { country: mocks.state.workspaceCountry } },
    isPending: mocks.state.settingsPending,
  }),
}));
vi.mock('@/hooks/queries/use-billing-queries', () => ({
  useCreditsBalance: () => ({ data: mocks.state.balance }),
  useBuyCredits: () => ({ mutateAsync: mocks.buyCreditsAsync, isPending: false }),
  useAutoTopUp: (enabled: boolean) => ({ data: enabled ? mocks.state.autoTopUp : undefined }),
  useUpdateAutoTopUp: () => ({ mutateAsync: mocks.autoTopUpAsync, isPending: false }),
}));
vi.mock('@/app/settings/billing/billing-details-dialog', () => ({
  BillingDetailsDialog: ({ open, onSaved }: { open: boolean; onSaved: () => void }) =>
    open ? (
      <div role="dialog" aria-label="billing details">
        <button type="button" onClick={onSaved}>
          save details
        </button>
      </div>
    ) : null,
}));
vi.mock('@/app/settings/billing/credit-checkout-return', () => ({ useCreditCheckoutReturn: () => undefined }));
vi.mock('@/app/settings/billing/buy-credits-dialog', () => ({
  BuyCreditsDialog: ({ open, onBuy }: { open: boolean; onBuy: (amount: number) => void }) =>
    open ? (
      <div role="dialog" aria-label="top-up">
        <button type="button" onClick={() => onBuy(5000)}>
          buy 5000
        </button>
      </div>
    ) : null,
}));
vi.mock('@/hooks/queries/use-phone-number-registration-queries', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/hooks/queries/use-phone-number-registration-queries')>()),
  useNumberSearch: (filters: { country: string; numberType: string; cityId?: string }, enabled: boolean) => {
    if (enabled) mocks.search(filters);
    return {
      data: mocks.state.found(filters),
      isLoading: enabled && mocks.state.searchPending,
      isError: mocks.state.searchFailed,
      refetch: mocks.searchAgain,
    };
  },
  useReserveNumber: () => ({
    mutate: mocks.reserve,
    mutateAsync: mocks.reserveAsync,
    isPending: mocks.state.reservePending,
  }),
  useBuyNumber: () => ({ mutateAsync: mocks.buyAsync, isPending: mocks.state.buyPending }),
  useRegistrationRequirement: (id: string | null) => {
    mocks.state.requirementId = id;
    return { data: id ? mocks.state.requirement : undefined, isError: mocks.state.requirementError };
  },
}));
vi.mock('./use-document-progress', () => ({
  useDocumentProgress: () => ({
    complete: mocks.state.docsComplete,
    progress: mocks.state.onetimeId ? { onetime: { id: mocks.state.onetimeId } } : null,
  }),
}));
vi.mock('./city-picker', () => ({
  CityPicker: ({ value, onChange }: { value: CoverageCity | null; onChange: (city: CoverageCity) => void }) => (
    <button
      type="button"
      onClick={() => onChange({ id: 'c1', name: 'Amsterdam', areaId: 'a1', areaName: 'Amsterdam' })}
    >
      {value ? `city:${value.name}` : 'pick city'}
    </button>
  ),
}));
vi.mock('./registration-flow', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./registration-flow')>()),
  RegistrationStepBody: (p: {
    step: string;
    selection: { identityId: string | null; identityType: 'personal' | 'business' | null; addressId: string | null };
    onSelectionChange: (s: {
      identityId: string | null;
      identityType: 'personal' | 'business' | null;
      addressId: string | null;
    }) => void;
    check: RegistrationCheck | null;
    onCheckChange: (c: RegistrationCheck | null) => void;
    problems: readonly { message: string }[];
    onFix: (step: 'identity') => void;
    areaName: string | null;
  }) => (
    <div>
      <p>{`body:${p.step}`}</p>
      <p>{`area:${p.areaName ?? ''}`}</p>
      <p>{`problems:${p.problems.map((x) => x.message).join('|')}`}</p>
      <p>{`check:${p.check === null ? 'none' : String(p.check.ok)}`}</p>
      <button
        type="button"
        onClick={() => p.onSelectionChange({ identityId: 'vrid1', identityType: 'personal', addressId: null })}
      >
        choose identity
      </button>
      <button
        type="button"
        onClick={() => p.onSelectionChange({ identityId: 'vrid2', identityType: 'personal', addressId: null })}
      >
        choose other identity
      </button>
      <button type="button" onClick={() => p.onSelectionChange({ ...p.selection, addressId: 'vrad1' })}>
        choose address
      </button>
      <button type="button" onClick={() => p.onCheckChange({ ok: true })}>
        pass check
      </button>
      <button
        type="button"
        onClick={() => p.onCheckChange({ ok: false, problems: [{ field: 'first_name', message: 'First name missing' }] })}
      >
        fail check
      </button>
      <button type="button" onClick={() => p.onFix('identity')}>
        fix identity
      </button>
    </div>
  ),
}));

import { NewNumberClient } from './new-number-client';
import { loadDraft, saveDraft, type PurchaseDraft } from './purchase-draft';

const t = en.settings.phoneNumbers.newNumber;
const DRAFT_KEY = 'weldcall-number-purchase-draft';
const FUTURE = '2099-01-01T12:00:00Z';
const PAST = '2020-01-01T12:00:00Z';

function group(overrides: Partial<NumberGroup> = {}): NumberGroup {
  return {
    id: 'g1',
    skuId: 'sku1',
    numberType: 'national',
    areaName: 'Amsterdam',
    prefix: '20',
    features: ['voice'],
    monthlyPriceTokens: 250,
    firstChargeTokens: 120,
    registration: 'none',
    requirementId: null,
    restrictionMessage: null,
    ...overrides,
  };
}

const DETAILS_GROUP = group({ id: 'g2', registration: 'details', requirementId: 'req1' });

function requirement(overrides: Partial<RegistrationRequirement> = {}): RegistrationRequirement {
  return {
    id: 'req1',
    numberType: 'national',
    identityType: 'any',
    personalAreaLevel: 'country',
    businessAreaLevel: 'country',
    addressAreaLevel: 'country',
    personalMandatoryFields: [],
    businessMandatoryFields: [],
    personalProofQty: 0,
    businessProofQty: 0,
    addressProofQty: 0,
    personalProofTypes: [],
    businessProofTypes: [],
    addressProofTypes: [],
    personalSupportingDocument: null,
    businessSupportingDocument: null,
    personalOnetimeDocument: null,
    businessOnetimeDocument: null,
    serviceDescriptionRequired: false,
    restrictionMessage: null,
    countryCode: 'NL',
    ...overrides,
  };
}

const SEARCH_WITH_NUMBERS: NumberSearchResult = {
  groups: [group()],
  numbers: [
    { id: 'n1', number: '31201111111', groupId: 'g1' },
    { id: 'n2', number: '31202222222', groupId: 'g1' },
  ],
  canPickNumber: true,
};

function draft(overrides: Partial<PurchaseDraft> = {}): PurchaseDraft {
  return {
    country: 'NL',
    numberType: 'national',
    city: null,
    group: group(),
    picked: { id: 'n1', number: '31201111111', groupId: 'g1' },
    reservation: { reservationId: 'res1', expiresAt: FUTURE },
    identityId: null,
    identityType: null,
    addressId: null,
    onetimeDocumentId: null,
    serviceDescription: '',
    displayName: '',
    step: 'confirm',
    ...overrides,
  };
}

/** Back from a top-up's checkout with a saved purchase. */
function arriveWithDraft(saved: PurchaseDraft) {
  saveDraft(saved);
  window.history.replaceState({}, '', '/settings/apps/phone-numbers/new-number?credits=success');
}

function apiError(status: number, body: unknown) {
  return new ApiError('failed', status, body);
}

function renderClient(isConfigured = true) {
  return render(<NewNumberClient isConfigured={isConfigured} />);
}

/** Every search for a national number finds `result`; the other types find nothing yet. */
function nationalFinds(result: NumberSearchResult) {
  mocks.state.found = ({ country, numberType }) =>
    country === 'NL' && numberType === 'national' ? result : undefined;
}

async function chooseNationalType() {
  await userEvent.click(screen.getByRole('combobox', { name: t.search.numberTypeLabel }));
  await userEvent.click(await screen.findByRole('option', { name: 'National' }));
}

const PAY = /^Pay .* and order$/;

beforeAll(() => {
  Element.prototype.hasPointerCapture ??= () => false;
  Element.prototype.setPointerCapture ??= () => {};
  Element.prototype.releasePointerCapture ??= () => {};
  Element.prototype.scrollIntoView ??= () => {};
});

describe('NewNumberClient', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.can.mockReturnValue(true);
    Object.assign(mocks.state, {
      found: () => undefined,
      searchPending: false,
      searchFailed: false,
      settingsPending: false,
      reservePending: false,
      buyPending: false,
      requirement: null,
      requirementError: false,
      requirementId: null,
      balance: { data: { boughtTokens: 1000 } },
      autoTopUp: undefined,
      workspaceCountry: 'NL',
      docsComplete: true,
      onetimeId: undefined,
    });
    sessionStorage.clear();
    window.history.replaceState({}, '', '/settings/apps/phone-numbers/new-number');
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  describe('the page', () => {
    it('shows the heading, and an empty purchase summary with Continue until a group is chosen', () => {
      renderClient();
      expect(screen.getByRole('heading', { name: t.title })).toBeInTheDocument();
      const summary = screen.getByRole('complementary', { name: t.summaryTitle });
      expect(within(summary).queryByText(t.confirm.chargeRow)).not.toBeInTheDocument();
      expect(within(summary).getByRole('button', { name: t.nav.continue })).toBeInTheDocument();
    });

    it('warns when the phone service is not configured', () => {
      renderClient(false);
      expect(screen.getByText(t.notConfigured)).toBeInTheDocument();
    });

    it('does not warn when the phone service is configured', () => {
      renderClient(true);
      expect(screen.queryByText(t.notConfigured)).not.toBeInTheDocument();
    });

    it('starts on the number step with the workspace country, without Back', () => {
      renderClient();
      expect(screen.getByText(/Netherlands \(\+31\)/)).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: t.nav.back })).not.toBeInTheDocument();
    });

    it('falls back to the United States when the workspace has no country', () => {
      mocks.state.workspaceCountry = undefined;
      renderClient();
      expect(screen.getByText(/United States \(\+1\)/)).toBeInTheDocument();
    });

    it('tells a person without telephony:manage that they cannot buy, and disables Continue', () => {
      mocks.can.mockImplementation((permission: string) => permission !== 'telephony:manage');
      renderClient();
      expect(screen.getByText(t.nav.noPermission)).toBeInTheDocument();
      expect(screen.getByRole('button', { name: t.nav.continue })).toBeDisabled();
    });

    it('shows no permission note to a person who may manage numbers', () => {
      renderClient();
      expect(screen.queryByText(t.nav.noPermission)).not.toBeInTheDocument();
    });
  });

  describe('searching', () => {
    it('searches on opening, for local numbers in every city of the workspace country', () => {
      mocks.state.found = () => ({ groups: [group({ numberType: 'local' })], numbers: [], canPickNumber: false });
      renderClient();
      expect(mocks.search).toHaveBeenLastCalledWith({ country: 'NL', numberType: 'local', cityId: undefined });
      expect(screen.getByRole('heading', { name: 'Amsterdam (+20)' })).toBeInTheDocument();
    });

    it('waits for the workspace country before it searches', () => {
      mocks.state.settingsPending = true;
      renderClient();
      expect(mocks.search).not.toHaveBeenCalled();
    });

    it('does not search when the phone service is off or the person may not buy numbers', () => {
      renderClient(false);
      mocks.can.mockReturnValue(false);
      renderClient();
      expect(mocks.search).not.toHaveBeenCalled();
    });

    it('searches again in the chosen city, and drops a group chosen before', async () => {
      mocks.state.found = () => ({ groups: [group({ numberType: 'local' })], numbers: [], canPickNumber: false });
      renderClient();
      await userEvent.click(screen.getByRole('button', { name: t.search.selectGroup }));
      const summary = screen.getByRole('complementary', { name: t.summaryTitle });
      expect(within(summary).getByText(t.confirm.chargeRow)).toBeInTheDocument();

      await userEvent.click(screen.getByRole('button', { name: 'pick city' }));
      expect(mocks.search).toHaveBeenLastCalledWith({ country: 'NL', numberType: 'local', cityId: 'c1' });
      expect(within(summary).queryByText(t.confirm.chargeRow)).not.toBeInTheDocument();
    });

    it('searches again for another number type, without a city', async () => {
      renderClient();
      await userEvent.click(screen.getByRole('button', { name: 'pick city' }));
      await chooseNationalType();
      expect(mocks.search).toHaveBeenLastCalledWith({ country: 'NL', numberType: 'national', cityId: undefined });
    });

    it('shows an error when the search fails, and searches again on retry', async () => {
      mocks.state.searchFailed = true;
      renderClient();
      expect(screen.getByRole('alert')).toHaveTextContent(t.search.searchFailed);
      await userEvent.click(within(screen.getByRole('alert')).getByRole('button'));
      expect(mocks.searchAgain).toHaveBeenCalledTimes(1);
    });

    it('drops the results when another country is chosen', async () => {
      nationalFinds({ groups: [group()], numbers: [], canPickNumber: false });
      renderClient();
      await chooseNationalType();
      expect(await screen.findByText(t.search.groupsTitle)).toBeInTheDocument();

      await userEvent.click(screen.getByText(/Netherlands \(\+31\)/));
      await userEvent.click(await screen.findByRole('option', { name: /Germany/ }));
      expect(screen.queryByText(t.search.groupsTitle)).not.toBeInTheDocument();
      expect(screen.getByText(/Germany \(\+49\)/)).toBeInTheDocument();
    });

    it('falls back to a local number when the new country lacks the chosen type', async () => {
      mocks.state.workspaceCountry = 'GB';
      renderClient();
      await userEvent.click(screen.getByRole('combobox', { name: t.search.numberTypeLabel }));
      await userEvent.click(await screen.findByRole('option', { name: 'Toll-free' }));
      expect(screen.queryByText('pick city')).not.toBeInTheDocument();

      await userEvent.click(screen.getByText(/United Kingdom \(\+44\)/));
      await userEvent.click(await screen.findByRole('option', { name: /Netherlands/ }));
      // Toll-free numbers are not sold in the Netherlands: back to a local number, which needs a city.
      expect(await screen.findByText('pick city')).toBeInTheDocument();
    });

    it('drops the results when another number type is chosen', async () => {
      nationalFinds({ groups: [group()], numbers: [], canPickNumber: false });
      renderClient();
      await chooseNationalType();
      expect(await screen.findByText(t.search.groupsTitle)).toBeInTheDocument();

      await userEvent.click(screen.getByRole('combobox', { name: t.search.numberTypeLabel }));
      await userEvent.click(await screen.findByRole('option', { name: 'Mobile' }));
      expect(screen.queryByText(t.search.groupsTitle)).not.toBeInTheDocument();
      // A mobile number has no city, so the picker is gone too.
      expect(screen.queryByText('pick city')).not.toBeInTheDocument();
    });
  });

  describe('choosing a group and a number', () => {
    async function reachGroups(result: NumberSearchResult) {
      nationalFinds(result);
      renderClient();
      await chooseNationalType();
      await screen.findByText(t.search.groupsTitle);
    }

    it('blocks Continue until a group is chosen and says why', async () => {
      await reachGroups(SEARCH_WITH_NUMBERS);
      await userEvent.click(screen.getByRole('button', { name: t.nav.continue }));
      expect(screen.getByRole('alert')).toHaveTextContent(t.nav.incomplete);
      expect(screen.getByRole('heading', { name: 'Amsterdam (+20)' })).toBeInTheDocument();
    });

    it('also blocks Continue until a number of the group is picked', async () => {
      await reachGroups(SEARCH_WITH_NUMBERS);
      await userEvent.click(screen.getByRole('button', { name: t.search.selectGroup }));
      await userEvent.click(screen.getByRole('button', { name: t.nav.continue }));
      expect(screen.getByRole('alert')).toHaveTextContent(t.nav.incomplete);
    });

    it('holds a picked number, then moves on to the confirm step', async () => {
      mocks.reserve.mockImplementation(
        (_id: string, options: { onSuccess: (r: { reservationId: string; expiresAt: string }) => void }) =>
          options.onSuccess({ reservationId: 'res9', expiresAt: FUTURE }),
      );
      await reachGroups(SEARCH_WITH_NUMBERS);
      await userEvent.click(screen.getByRole('button', { name: t.search.selectGroup }));
      await userEvent.click(screen.getByRole('radio', { name: '+31202222222' }));
      expect(mocks.reserve).toHaveBeenCalledWith('n2', expect.any(Object));
      expect(await screen.findByText(/^Held for you until /)).toBeInTheDocument();

      await userEvent.click(screen.getByRole('button', { name: t.nav.continue }));
      expect(screen.getByRole('heading', { name: t.confirm.title })).toBeInTheDocument();
      expect(screen.getByText('+31202222222')).toBeInTheDocument();
      // The last step has no Continue, and Back returns to the number step.
      expect(screen.queryByRole('button', { name: t.nav.continue })).not.toBeInTheDocument();
      await userEvent.click(screen.getByRole('button', { name: t.nav.back }));
      expect(screen.getByText(t.search.groupsTitle)).toBeInTheDocument();
    });

    it('shows an error and keeps Continue blocked when the number cannot be held', async () => {
      mocks.reserve.mockImplementation((_id: string, options: { onError: () => void }) => options.onError());
      await reachGroups(SEARCH_WITH_NUMBERS);
      await userEvent.click(screen.getByRole('button', { name: t.search.selectGroup }));
      await userEvent.click(screen.getByRole('radio', { name: '+31201111111' }));
      expect(await screen.findByText(t.search.reserveFailed)).toBeInTheDocument();

      await userEvent.click(screen.getByRole('button', { name: t.nav.continue }));
      expect(screen.getByText(t.nav.incomplete)).toBeInTheDocument();
      expect(screen.queryByRole('heading', { name: t.confirm.title })).not.toBeInTheDocument();
    });

    it('goes straight on when the group gives any number of its area', async () => {
      await reachGroups({ groups: [group()], numbers: [], canPickNumber: false });
      await userEvent.click(screen.getByRole('button', { name: t.search.selectGroup }));
      // Said on the step, and in the purchase summary's number row.
      expect(screen.getAllByText('You get a number in Amsterdam.')).toHaveLength(2);
      await userEvent.click(screen.getByRole('button', { name: t.nav.continue }));
      expect(screen.getByRole('heading', { name: t.confirm.title })).toBeInTheDocument();
    });

    it('puts the chosen group, its monthly price and what is charged now in the purchase summary', async () => {
      await reachGroups({ groups: [group()], numbers: [], canPickNumber: false });
      await userEvent.click(screen.getByRole('button', { name: t.search.selectGroup }));
      const summary = screen.getByRole('complementary', { name: t.summaryTitle });
      expect(within(summary).getByText('Netherlands')).toBeInTheDocument();
      expect(within(summary).getByText('National')).toBeInTheDocument();
      expect(within(summary).getByText('250 credits (€2.50)')).toBeInTheDocument();
      expect(within(summary).getByText(t.confirm.chargeRow)).toBeInTheDocument();
      expect(within(summary).getByText('120 credits (€1.20)')).toBeInTheDocument();
    });

    it('keeps the choice when the same group is selected again, and clears the number for another group', async () => {
      mocks.reserve.mockImplementation(
        (_id: string, options: { onSuccess: (r: { reservationId: string; expiresAt: string }) => void }) =>
          options.onSuccess({ reservationId: 'res9', expiresAt: FUTURE }),
      );
      const result: NumberSearchResult = {
        groups: [group(), group({ id: 'g3', areaName: 'Utrecht', prefix: '30' })],
        numbers: [
          { id: 'n1', number: '31201111111', groupId: 'g1' },
          { id: 'n5', number: '31305555555', groupId: 'g3' },
        ],
        canPickNumber: true,
      };
      await reachGroups(result);
      await userEvent.click(screen.getAllByRole('button', { name: t.search.selectGroup })[0]!);
      await userEvent.click(screen.getByRole('radio', { name: '+31201111111' }));
      expect(await screen.findByText(/^Held for you until /)).toBeInTheDocument();

      // Selecting the chosen group again changes nothing.
      await userEvent.click(screen.getByRole('button', { name: t.search.selectedGroup }));
      expect(screen.getByText(/^Held for you until /)).toBeInTheDocument();

      await userEvent.click(screen.getByRole('button', { name: t.search.selectGroup }));
      expect(screen.queryByText(/^Held for you until /)).not.toBeInTheDocument();
      expect(screen.getByRole('radio', { name: '+31305555555' })).toBeInTheDocument();
    });
  });

  describe('the registration steps', () => {
    async function reachRegistration() {
      mocks.state.requirement = requirement();
      nationalFinds({ groups: [DETAILS_GROUP], numbers: [], canPickNumber: false });
      renderClient();
      await chooseNationalType();
      await screen.findByText(t.search.groupsTitle);
      await userEvent.click(screen.getByRole('button', { name: t.search.selectGroup }));
    }

    it('waits for the requirement before moving past the number step', async () => {
      mocks.state.requirement = null;
      nationalFinds({ groups: [DETAILS_GROUP], numbers: [], canPickNumber: false });
      renderClient();
      await chooseNationalType();
      await userEvent.click(await screen.findByRole('button', { name: t.search.selectGroup }));
      await userEvent.click(screen.getByRole('button', { name: t.nav.continue }));
      expect(screen.getByRole('alert')).toHaveTextContent(t.nav.incomplete);
    });

    it('leads through identity, address and the check to the payment', async () => {
      await reachRegistration();
      await userEvent.click(screen.getByRole('button', { name: t.nav.continue }));
      expect(screen.getByText('body:identity')).toBeInTheDocument();
      expect(screen.getByText('area:Amsterdam')).toBeInTheDocument();

      // No identity yet: Continue is blocked.
      await userEvent.click(screen.getByRole('button', { name: t.nav.continue }));
      expect(screen.getByRole('alert')).toHaveTextContent(t.nav.incomplete);

      await userEvent.click(screen.getByRole('button', { name: 'choose identity' }));
      await userEvent.click(screen.getByRole('button', { name: t.nav.continue }));
      expect(screen.getByText('body:address')).toBeInTheDocument();
      // The block message goes away on the new step.
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();

      await userEvent.click(screen.getByRole('button', { name: 'choose address' }));
      await userEvent.click(screen.getByRole('button', { name: t.nav.continue }));
      expect(screen.getByText('body:check')).toBeInTheDocument();

      // The check has to pass first.
      await userEvent.click(screen.getByRole('button', { name: t.nav.continue }));
      expect(screen.getByText('body:check')).toBeInTheDocument();
      await userEvent.click(screen.getByRole('button', { name: 'pass check' }));
      await userEvent.click(screen.getByRole('button', { name: t.nav.continue }));
      expect(screen.getByRole('heading', { name: t.confirm.title })).toBeInTheDocument();
    });

    it('shows the problems of a failed check next to the step, and clears them when it passes', async () => {
      await reachRegistration();
      await userEvent.click(screen.getByRole('button', { name: t.nav.continue }));
      await userEvent.click(screen.getByRole('button', { name: 'choose identity' }));
      await userEvent.click(screen.getByRole('button', { name: t.nav.continue }));
      await userEvent.click(screen.getByRole('button', { name: 'choose address' }));
      await userEvent.click(screen.getByRole('button', { name: t.nav.continue }));

      await userEvent.click(screen.getByRole('button', { name: 'fail check' }));
      expect(screen.getByText('problems:First name missing')).toBeInTheDocument();
      await userEvent.click(screen.getByRole('button', { name: 'pass check' }));
      expect(screen.getByText('problems:')).toBeInTheDocument();
    });

    it('goes back to the step a problem belongs to and runs the check again afterwards', async () => {
      await reachRegistration();
      await userEvent.click(screen.getByRole('button', { name: t.nav.continue }));
      await userEvent.click(screen.getByRole('button', { name: 'choose identity' }));
      await userEvent.click(screen.getByRole('button', { name: t.nav.continue }));
      await userEvent.click(screen.getByRole('button', { name: 'choose address' }));
      await userEvent.click(screen.getByRole('button', { name: t.nav.continue }));
      await userEvent.click(screen.getByRole('button', { name: 'pass check' }));
      expect(screen.getByText('check:true')).toBeInTheDocument();

      await userEvent.click(screen.getByRole('button', { name: 'fix identity' }));
      expect(screen.getByText('body:identity')).toBeInTheDocument();
      await userEvent.click(screen.getByRole('button', { name: t.nav.continue }));
      await userEvent.click(screen.getByRole('button', { name: t.nav.continue }));
      // Arriving at the check again starts it over.
      expect(screen.getByText('body:check')).toBeInTheDocument();
      expect(screen.getByText('check:none')).toBeInTheDocument();
    });

    it('voids a passed check when another identity is chosen', async () => {
      await reachRegistration();
      await userEvent.click(screen.getByRole('button', { name: t.nav.continue }));
      await userEvent.click(screen.getByRole('button', { name: 'choose identity' }));
      await userEvent.click(screen.getByRole('button', { name: t.nav.continue }));
      await userEvent.click(screen.getByRole('button', { name: 'choose address' }));
      await userEvent.click(screen.getByRole('button', { name: t.nav.continue }));
      await userEvent.click(screen.getByRole('button', { name: 'pass check' }));

      // Pick another identity on the check step (the stub offers it everywhere).
      await userEvent.click(screen.getByRole('button', { name: 'choose other identity' }));
      expect(screen.getByText('check:none')).toBeInTheDocument();
    });

    it('moves back one step', async () => {
      await reachRegistration();
      await userEvent.click(screen.getByRole('button', { name: t.nav.continue }));
      expect(screen.getByText('body:identity')).toBeInTheDocument();
      await userEvent.click(screen.getByRole('button', { name: t.nav.back }));
      expect(screen.getByText(t.search.groupsTitle)).toBeInTheDocument();
    });

    it('shows an error when the requirement cannot be loaded', async () => {
      await reachRegistration();
      await userEvent.click(screen.getByRole('button', { name: t.nav.continue }));
      mocks.state.requirement = null;
      mocks.state.requirementError = true;
      await userEvent.click(screen.getByRole('button', { name: 'choose identity' }));
      expect(await screen.findByText(t.search.searchFailed)).toBeInTheDocument();
    });

    it('shows a spinner while the requirement loads', async () => {
      await reachRegistration();
      await userEvent.click(screen.getByRole('button', { name: t.nav.continue }));
      mocks.state.requirement = null;
      mocks.state.requirementError = false;
      await userEvent.click(screen.getByRole('button', { name: 'choose identity' }));
      expect(screen.queryByText('body:identity')).not.toBeInTheDocument();
    });

    it('keeps the identity when another group has the same requirement, and starts over for another one', async () => {
      mocks.state.requirement = requirement();
      nationalFinds({
        groups: [
          DETAILS_GROUP,
          { ...DETAILS_GROUP, id: 'g4', areaName: 'Utrecht' },
          { ...DETAILS_GROUP, id: 'g5', areaName: 'Rotterdam', requirementId: 'req2' },
        ],
        numbers: [],
        canPickNumber: false,
      });
      renderClient();
      await chooseNationalType();
      await screen.findByText(t.search.groupsTitle);
      const selectButtons = () => screen.getAllByRole('button', { name: t.search.selectGroup });
      await userEvent.click(selectButtons()[0]!);
      await userEvent.click(screen.getByRole('button', { name: t.nav.continue }));
      await userEvent.click(screen.getByRole('button', { name: 'choose identity' }));
      await userEvent.click(screen.getByRole('button', { name: t.nav.back }));

      // Same requirement: the identity stays.
      await userEvent.click(selectButtons()[0]!);
      await userEvent.click(screen.getByRole('button', { name: t.nav.continue }));
      await userEvent.click(screen.getByRole('button', { name: t.nav.continue }));
      expect(screen.getByText('body:address')).toBeInTheDocument();
      await userEvent.click(screen.getByRole('button', { name: t.nav.back }));
      await userEvent.click(screen.getByRole('button', { name: t.nav.back }));

      // Another requirement: it starts over.
      await userEvent.click(selectButtons()[1]!);
      await userEvent.click(screen.getByRole('button', { name: t.nav.continue }));
      await userEvent.click(screen.getByRole('button', { name: t.nav.continue }));
      expect(screen.getByText('body:identity')).toBeInTheDocument();
      expect(screen.getByRole('alert')).toHaveTextContent(t.nav.incomplete);
    });
  });

  describe('paying', () => {
    beforeEach(() => {
      mocks.buyAsync.mockResolvedValue({ status: 'active' });
    });

    it.each([
      ['active', t.confirm.orderedActive],
      ['pending', t.confirm.orderedPending],
      ['ordering', t.confirm.orderedOrdering],
    ])('tells the customer when the order comes back %s, and returns to the list', async (status, message) => {
      mocks.buyAsync.mockResolvedValue({ status });
      arriveWithDraft(draft({ serviceDescription: '  Support line  ', displayName: ' Sales ' }));
      renderClient();
      await userEvent.click(screen.getByRole('button', { name: PAY }));

      await waitFor(() => expect(mocks.toastSuccess).toHaveBeenCalledWith(message));
      expect(mocks.push).toHaveBeenCalledWith('/settings/apps/phone-numbers');
      expect(mocks.buyAsync).toHaveBeenCalledWith({
        groupId: 'g1',
        skuId: 'sku1',
        countryCode: 'NL',
        numberType: 'national',
        availableNumberId: 'n1',
        number: '31201111111',
        reservationId: 'res1',
        serviceDescription: 'Support line',
        displayName: 'Sales',
      });
      expect(sessionStorage.getItem(DRAFT_KEY)).toBeNull();
    });

    it('orders any number of the group without a number or reservation', async () => {
      arriveWithDraft(draft({ picked: null, reservation: null }));
      renderClient();
      await userEvent.click(screen.getByRole('button', { name: PAY }));
      await waitFor(() => expect(mocks.buyAsync).toHaveBeenCalledTimes(1));
      expect(mocks.buyAsync).toHaveBeenCalledWith({
        groupId: 'g1',
        skuId: 'sku1',
        countryCode: 'NL',
        numberType: 'national',
      });
      expect(mocks.reserveAsync).not.toHaveBeenCalled();
    });

    it('sends the registration and the order document with the purchase', async () => {
      mocks.state.requirement = requirement({ serviceDescriptionRequired: true });
      mocks.state.onetimeId = 'vrdoc1';
      arriveWithDraft(
        draft({
          group: DETAILS_GROUP,
          identityId: 'vrid1',
          identityType: 'personal',
          addressId: 'vrad1',
          serviceDescription: 'Support line',
        }),
      );
      renderClient();
      await userEvent.click(screen.getByRole('button', { name: PAY }));
      await waitFor(() => expect(mocks.buyAsync).toHaveBeenCalledTimes(1));
      expect(mocks.buyAsync).toHaveBeenCalledWith(
        expect.objectContaining({
          groupId: 'g2',
          identityId: 'vrid1',
          addressId: 'vrad1',
          onetimeDocumentId: 'vrdoc1',
          serviceDescription: 'Support line',
        }),
      );
    });

    it('holds a lapsed number again before buying with the new reservation', async () => {
      mocks.reserveAsync.mockResolvedValue({ reservationId: 'res2', expiresAt: FUTURE });
      arriveWithDraft(draft({ reservation: { reservationId: 'res1', expiresAt: PAST } }));
      renderClient();
      await userEvent.click(screen.getByRole('button', { name: PAY }));
      await waitFor(() => expect(mocks.buyAsync).toHaveBeenCalledTimes(1));
      expect(mocks.reserveAsync).toHaveBeenCalledWith('n1');
      expect(mocks.buyAsync).toHaveBeenCalledWith(expect.objectContaining({ reservationId: 'res2' }));
    });

    it('does not hold the number again while its reservation is still good', async () => {
      arriveWithDraft(draft());
      renderClient();
      await userEvent.click(screen.getByRole('button', { name: PAY }));
      await waitFor(() => expect(mocks.buyAsync).toHaveBeenCalledTimes(1));
      expect(mocks.reserveAsync).not.toHaveBeenCalled();
    });

    it('says the order failed when a lapsed number cannot be held again', async () => {
      mocks.reserveAsync.mockRejectedValue(new Error('gone'));
      arriveWithDraft(draft({ reservation: { reservationId: 'res1', expiresAt: PAST } }));
      renderClient();
      await userEvent.click(screen.getByRole('button', { name: PAY }));
      await waitFor(() => expect(mocks.toastError).toHaveBeenCalledWith(t.confirm.buyFailed));
      expect(mocks.buyAsync).not.toHaveBeenCalled();
    });

    it('shows the insufficient-credits banner with the figures when the purchase is refused for credits', async () => {
      mocks.buyAsync.mockRejectedValue(
        apiError(402, { error: { code: 'INSUFFICIENT_CREDITS', details: { required: 1200, currentBalance: 300 } } }),
      );
      arriveWithDraft(draft());
      renderClient();
      await userEvent.click(screen.getByRole('button', { name: PAY }));
      expect(await screen.findByText(t.confirm.insufficientTitle)).toBeInTheDocument();
      expect(screen.getByText('You need 1,200 credits (€12.00) and have 300 credits (€3.00).', { exact: false })).toBeInTheDocument();
      expect(mocks.push).not.toHaveBeenCalled();
    });

    it('shows the plain insufficient-credits notice when the refusal carries no figures', async () => {
      mocks.buyAsync.mockRejectedValue(apiError(402, { error: { code: 'INSUFFICIENT_CREDITS' } }));
      arriveWithDraft(draft());
      renderClient();
      await userEvent.click(screen.getByRole('button', { name: PAY }));
      expect(await screen.findByText(t.confirm.insufficient, { exact: false })).toBeInTheDocument();
    });

    it('goes back to the check with the problems when the registration is incomplete', async () => {
      mocks.state.requirement = requirement();
      mocks.buyAsync.mockRejectedValue(
        apiError(422, {
          error: {
            code: 'REGISTRATION_INCOMPLETE',
            details: { problems: [{ field: 'first_name', message: 'First name missing' }] },
          },
        }),
      );
      arriveWithDraft(
        draft({ group: DETAILS_GROUP, identityId: 'vrid1', identityType: 'personal', addressId: 'vrad1' }),
      );
      renderClient();
      await userEvent.click(screen.getByRole('button', { name: PAY }));

      expect(await screen.findByText('body:check')).toBeInTheDocument();
      expect(screen.getByText('problems:First name missing')).toBeInTheDocument();
      expect(screen.getByText('check:false')).toBeInTheDocument();
      expect(mocks.toastError).toHaveBeenCalledWith(t.confirm.incomplete);
    });

    it('goes back to the number step when the number was taken in the meantime', async () => {
      mocks.buyAsync.mockRejectedValue(apiError(409, { error: { code: 'CONFLICT' } }));
      arriveWithDraft(draft());
      renderClient();
      await userEvent.click(screen.getByRole('button', { name: PAY }));

      await waitFor(() => expect(mocks.toastError).toHaveBeenCalledWith(t.confirm.numberTaken));
      expect(screen.getByRole('combobox', { name: t.search.numberTypeLabel })).toBeInTheDocument();
      // The number is gone, so what is for sale is read again.
      expect(mocks.searchAgain).toHaveBeenCalledTimes(1);
      expect(screen.queryByRole('heading', { name: t.confirm.title })).not.toBeInTheDocument();
    });

    it('keeps the pick and says ordering is unavailable when the carrier account refuses', async () => {
      mocks.buyAsync.mockRejectedValue(apiError(503, { error: { code: 'SERVICE_UNAVAILABLE' } }));
      arriveWithDraft(draft());
      renderClient();
      await userEvent.click(screen.getByRole('button', { name: PAY }));

      await waitFor(() => expect(mocks.toastError).toHaveBeenCalledWith(t.confirm.orderingUnavailable));
      expect(mocks.toastError).not.toHaveBeenCalledWith(t.confirm.numberTaken);
      expect(screen.getByRole('heading', { name: t.confirm.title })).toBeInTheDocument();
    });

    it('shows a general error for any other failure and stays on the confirm step', async () => {
      mocks.buyAsync.mockRejectedValue(new Error('boom'));
      arriveWithDraft(draft());
      renderClient();
      await userEvent.click(screen.getByRole('button', { name: PAY }));
      await waitFor(() => expect(mocks.toastError).toHaveBeenCalledWith(t.confirm.buyFailed));
      expect(screen.getByRole('heading', { name: t.confirm.title })).toBeInTheDocument();
    });

    it('shows the ordering state while the purchase runs', () => {
      mocks.state.buyPending = true;
      arriveWithDraft(draft());
      renderClient();
      expect(screen.getByRole('button', { name: t.confirm.paying })).toBeDisabled();
    });

    it('does not let a person without telephony:manage pay', () => {
      mocks.can.mockImplementation((permission: string) => permission !== 'telephony:manage');
      arriveWithDraft(draft());
      renderClient();
      expect(screen.getByRole('button', { name: PAY })).toBeDisabled();
    });
  });

  describe('paying on the plan’s bill', () => {
    const PLAN: NumberBilling = {
      payer: 'plan',
      hasPaymentMethod: true,
      pastDue: false,
      renewsAt: '2027-01-14T10:00:00.000Z',
    };
    const TOP_UP: AutoTopUpSettings = {
      available: true,
      paymentMethod: true,
      enabled: false,
      threshold: 200,
      amount: 1000,
      lastTopUpAt: null,
      failedAt: null,
    };

    /** The confirm step of a number the plan pays for. */
    async function reachConfirm() {
      mocks.state.balance = { data: { currentBalance: 40, boughtTokens: 0 } };
      nationalFinds({ groups: [group()], numbers: [], canPickNumber: false, billing: PLAN });
      renderClient();
      await chooseNationalType();
      await screen.findByText(t.search.groupsTitle);
      await userEvent.click(screen.getByRole('button', { name: t.search.selectGroup }));
      await userEvent.click(screen.getByRole('button', { name: t.nav.continue }));
      expect(await screen.findByRole('heading', { name: t.confirm.title })).toBeInTheDocument();
    }

    it('orders without any bought credits', async () => {
      mocks.buyAsync.mockResolvedValue({ status: 'active' });
      await reachConfirm();
      const summary = screen.getByRole('complementary', { name: t.summaryTitle });
      expect(within(summary).getByText('€2.50')).toBeInTheDocument();
      expect(within(summary).getByText('€1.20')).toBeInTheDocument();
      expect(within(summary).getByText(t.search.firstChargeHintPlan)).toBeInTheDocument();
      expect(within(summary).getByText('40 credits (€0.40)')).toBeInTheDocument();
      expect(screen.queryByText(t.confirm.insufficientTitle)).not.toBeInTheDocument();
      await userEvent.click(screen.getByRole('button', { name: 'Pay €1.20 excl. VAT and order' }));
      await waitFor(() => expect(mocks.push).toHaveBeenCalledWith('/settings/apps/phone-numbers'));
      expect(mocks.autoTopUpAsync).not.toHaveBeenCalled();
    });

    it.each([
      ['PAID_PLAN_REQUIRED', t.billing.planRequiredTitle],
      ['PAYMENT_OUTSTANDING', t.billing.paymentOutstandingTitle],
      ['PAYMENT_METHOD_REQUIRED', t.billing.paymentMethodRequiredTitle],
      ['PAYMENT_FAILED', t.billing.paymentFailedTitle],
    ])('says what to do about %s and stays on the step', async (code, title) => {
      mocks.buyAsync.mockRejectedValue(apiError(402, { error: { code } }));
      await reachConfirm();
      await userEvent.click(screen.getByRole('button', { name: PAY }));
      expect(await screen.findByText(title)).toBeInTheDocument();
      expect(screen.queryByText(t.confirm.insufficientTitle)).not.toBeInTheDocument();
      expect(mocks.push).not.toHaveBeenCalled();
    });

    it('asks for the billing details, then orders', async () => {
      mocks.buyAsync
        .mockRejectedValueOnce(apiError(400, { error: { code: 'BILLING_DETAILS_REQUIRED' } }))
        .mockResolvedValueOnce({ status: 'active' });
      await reachConfirm();
      await userEvent.click(screen.getByRole('button', { name: PAY }));
      await userEvent.click(await screen.findByRole('button', { name: 'save details' }));
      await waitFor(() => expect(mocks.push).toHaveBeenCalledWith('/settings/apps/phone-numbers'));
      expect(mocks.toastInfo).toHaveBeenCalledWith(t.confirm.billingDetailsNeeded);
      expect(mocks.buyAsync).toHaveBeenCalledTimes(2);
    });

    it('switches auto top-up on with the purchase when asked to', async () => {
      mocks.state.autoTopUp = TOP_UP;
      mocks.buyAsync.mockResolvedValue({ status: 'active' });
      mocks.autoTopUpAsync.mockResolvedValue({ ...TOP_UP, enabled: true });
      await reachConfirm();
      await userEvent.click(screen.getByRole('checkbox', { name: t.confirm.autoTopUpLabel }));
      await userEvent.click(screen.getByRole('button', { name: PAY }));
      await waitFor(() => expect(mocks.push).toHaveBeenCalledWith('/settings/apps/phone-numbers'));
      expect(mocks.autoTopUpAsync).toHaveBeenCalledWith({ enabled: true, threshold: 200, amount: 1000 });
      expect(mocks.buyAsync.mock.calls[0][0]).not.toHaveProperty('autoTopUp');
    });

    it('keeps the order when auto top-up could not be switched on, and says so', async () => {
      mocks.state.autoTopUp = TOP_UP;
      mocks.buyAsync.mockResolvedValue({ status: 'active' });
      mocks.autoTopUpAsync.mockRejectedValue(new Error('down'));
      await reachConfirm();
      await userEvent.click(screen.getByRole('checkbox', { name: t.confirm.autoTopUpLabel }));
      await userEvent.click(screen.getByRole('button', { name: PAY }));
      await waitFor(() => expect(mocks.push).toHaveBeenCalledWith('/settings/apps/phone-numbers'));
      expect(mocks.toastSuccess).toHaveBeenCalledWith(t.confirm.orderedActive);
      expect(mocks.toastError).toHaveBeenCalledWith(en.settings.billing.creditsWallet.autoTopUp.saveFailed);
    });
  });

  describe('topping up credits', () => {
    function stubLocation() {
      const location = {
        href: 'http://localhost/settings/apps/phone-numbers/new-number?credits=success',
        search: '?credits=success',
        pathname: '/settings/apps/phone-numbers/new-number',
      };
      vi.stubGlobal('location', location);
      return location;
    }

    beforeEach(() => {
      mocks.state.balance = { data: { boughtTokens: 10 } };
    });

    it('saves the purchase and goes to the checkout', async () => {
      mocks.buyCreditsAsync.mockResolvedValue({ url: 'https://pay.example/checkout' });
      saveDraft(draft({ serviceDescription: 'Support line', displayName: 'Sales' }));
      const location = stubLocation();
      renderClient();

      await userEvent.click(screen.getByRole('button', { name: t.confirm.topUp }));
      await userEvent.click(screen.getByRole('button', { name: 'buy 5000' }));

      await waitFor(() => expect(location.href).toBe('https://pay.example/checkout'));
      expect(mocks.buyCreditsAsync).toHaveBeenCalledWith({
        amount: 5000,
        returnPath: '/settings/apps/phone-numbers/new-number',
      });
      const stored = loadDraft();
      expect(stored?.step).toBe('confirm');
      expect(stored?.group.id).toBe('g1');
      expect(stored?.picked?.id).toBe('n1');
      expect(stored?.serviceDescription).toBe('Support line');
      expect(stored?.displayName).toBe('Sales');
    });

    it('says so when no checkout address came back', async () => {
      mocks.buyCreditsAsync.mockResolvedValue({ url: '' });
      saveDraft(draft());
      stubLocation();
      renderClient();
      await userEvent.click(screen.getByRole('button', { name: t.confirm.topUp }));
      await userEvent.click(screen.getByRole('button', { name: 'buy 5000' }));
      await waitFor(() =>
        expect(mocks.toastError).toHaveBeenCalledWith(en.settings.billing.creditsWallet.purchaseFailed),
      );
    });

    it('says so when the checkout could not be started', async () => {
      mocks.buyCreditsAsync.mockRejectedValue(new Error('down'));
      saveDraft(draft());
      stubLocation();
      renderClient();
      await userEvent.click(screen.getByRole('button', { name: t.confirm.topUp }));
      await userEvent.click(screen.getByRole('button', { name: 'buy 5000' }));
      await waitFor(() =>
        expect(mocks.toastError).toHaveBeenCalledWith(en.settings.billing.creditsWallet.purchaseFailed),
      );
    });

    it('offers no top-up to a person without billing:manage', () => {
      mocks.can.mockImplementation((permission: string) => permission !== 'billing:manage');
      saveDraft(draft());
      stubLocation();
      renderClient();
      expect(screen.getByText(t.confirm.insufficientTitle)).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: t.confirm.topUp })).not.toBeInTheDocument();
      expect(screen.getByText(t.confirm.topUpDenied, { exact: false })).toBeInTheDocument();
    });

    it('treats an unreadable balance as unknown', () => {
      mocks.state.balance = { data: 'not a balance' };
      saveDraft(draft());
      stubLocation();
      renderClient();
      expect(screen.queryByText(t.confirm.balanceRow)).not.toBeInTheDocument();
      expect(screen.queryByText(t.confirm.insufficientTitle)).not.toBeInTheDocument();
    });
  });

  describe('coming back from a checkout', () => {
    it('restores the saved purchase once and says so', () => {
      arriveWithDraft(draft({ displayName: 'Sales' }));
      renderClient();
      expect(mocks.toastInfo).toHaveBeenCalledWith(t.restored);
      expect(screen.getByRole('heading', { name: t.confirm.title })).toBeInTheDocument();
      expect(screen.getByText('+31201111111')).toBeInTheDocument();
      expect(screen.getByLabelText(t.confirm.displayNameLabel)).toHaveValue('Sales');
      expect(sessionStorage.getItem(DRAFT_KEY)).toBeNull();
    });

    it('also restores it when the checkout is named by its id', () => {
      saveDraft(draft());
      window.history.replaceState({}, '', '/settings/apps/phone-numbers/new-number?checkout=ctp_1');
      renderClient();
      expect(mocks.toastInfo).toHaveBeenCalledWith(t.restored);
    });

    it('ignores a saved purchase when the person did not come back from a checkout', () => {
      saveDraft(draft());
      renderClient();
      expect(mocks.toastInfo).not.toHaveBeenCalled();
      expect(screen.queryByRole('heading', { name: t.confirm.title })).not.toBeInTheDocument();
      expect(sessionStorage.getItem(DRAFT_KEY)).not.toBeNull();
    });

    it('starts fresh when returning from a checkout without a saved purchase', () => {
      window.history.replaceState({}, '', '/settings/apps/phone-numbers/new-number?credits=cancelled');
      renderClient();
      expect(mocks.toastInfo).not.toHaveBeenCalled();
      expect(screen.getByRole('combobox', { name: t.search.numberTypeLabel })).toBeInTheDocument();
    });
  });
});
