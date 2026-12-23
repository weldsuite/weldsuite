import type { AnchorHTMLAttributes } from 'react';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type {
  AvailableDid,
  CoverageCity,
  NumberBilling,
  NumberGroup,
  NumberSearchResult,
} from '@weldsuite/app-api-client/schemas/phone-number-registration';
import { en } from '@weldsuite/i18n/locales/en';

const AMSTERDAM: CoverageCity = { id: 'c1', name: 'Amsterdam', areaId: 'a1', areaName: 'Amsterdam' };

vi.mock('@/lib/router', () => ({
  Link: ({ href, children, ...rest }: AnchorHTMLAttributes<HTMLAnchorElement>) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));
vi.mock('@/lib/i18n', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/i18n')>()),
  getLocale: () => 'en',
}));
vi.mock('@weldsuite/i18n/client', () => ({ useTranslations: () => (key: string) => key }));
vi.mock('@/components/country-flag', () => ({ CountryFlag: ({ code }: { code: string }) => <i data-testid={`flag-${code}`} /> }));
vi.mock('./city-picker', () => ({
  CityPicker: ({
    value,
    onChange,
    anyLabel,
  }: {
    value: CoverageCity | null;
    onChange: (city: CoverageCity | null) => void;
    anyLabel?: string;
  }) => (
    <div>
      <button type="button" onClick={() => onChange(null)}>
        {anyLabel}
      </button>
      <button
        type="button"
        onClick={() => onChange({ id: 'c1', name: 'Amsterdam', areaId: 'a1', areaName: 'Amsterdam' })}
      >
        {value ? `city:${value.name}` : 'pick city'}
      </button>
    </div>
  ),
}));

import { NumberStep, numberTypeText, type NumberStepProps } from './number-step';

const t = en.settings.phoneNumbers.newNumber;

function group(overrides: Partial<NumberGroup> = {}): NumberGroup {
  return {
    id: 'g1',
    skuId: 's1',
    numberType: 'local',
    areaName: 'Amsterdam',
    prefix: '20',
    features: ['voice'],
    monthlyPriceTokens: 250,
    firstChargeTokens: 1,
    registration: 'details',
    requirementId: 'r1',
    restrictionMessage: null,
    ...overrides,
  };
}

const NUMBERS: AvailableDid[] = [
  { id: 'n1', number: '31201111111', groupId: 'g1' },
  { id: 'n2', number: '31202222222', groupId: 'g1' },
  { id: 'n3', number: '31303333333', groupId: 'g2' },
];

function props(overrides: Partial<NumberStepProps> = {}): NumberStepProps {
  return {
    country: 'NL',
    onCountryChange: vi.fn(),
    numberType: 'national',
    onNumberTypeChange: vi.fn(),
    city: null,
    onCityChange: vi.fn(),
    isSearching: false,
    searchFailed: false,
    onRetrySearch: vi.fn(),
    result: null,
    selectedGroup: null,
    onSelectGroup: vi.fn(),
    picked: null,
    onPick: vi.fn(),
    isReserving: false,
    reserveFailed: false,
    reservation: null,
    canManageBilling: true,
    ...overrides,
  };
}

beforeAll(() => {
  // Radix Select and Popover need these, and jsdom has none of them.
  Element.prototype.hasPointerCapture ??= () => false;
  Element.prototype.setPointerCapture ??= () => {};
  Element.prototype.releasePointerCapture ??= () => {};
  Element.prototype.scrollIntoView ??= () => {};
});

describe('number step helpers', () => {
  it('names every number type', () => {
    expect(numberTypeText('local', t)).toBe('Local');
    expect(numberTypeText('national', t)).toBe('National');
    expect(numberTypeText('mobile', t)).toBe('Mobile');
    expect(numberTypeText('toll_free', t)).toBe('Toll-free');
  });
});

describe('NumberStep', () => {
  beforeEach(() => vi.clearAllMocks());

  it('shows the picked country and lets another one be chosen', async () => {
    const p = props();
    render(<NumberStep {...p} />);
    const trigger = screen.getByRole('combobox', { name: `${t.search.countryLabel} Netherlands (+31)` });
    expect(within(trigger).getByTestId('flag-NL')).toBeInTheDocument();
    await userEvent.click(trigger);
    const germany = await screen.findByRole('option', { name: /Germany/ });
    expect(within(germany).getByTestId('flag-DE')).toBeInTheDocument();
    await userEvent.click(germany);
    expect(p.onCountryChange).toHaveBeenCalledWith('DE');
  });

  it('asks to select a country when the code is unknown', () => {
    render(<NumberStep {...props({ country: 'ZZ' })} />);
    expect(screen.getByText(t.search.selectCountry)).toBeInTheDocument();
  });

  it('changes the number type from the select', async () => {
    const p = props();
    render(<NumberStep {...p} />);
    await userEvent.click(screen.getByRole('combobox', { name: t.search.numberTypeLabel }));
    await userEvent.click(await screen.findByRole('option', { name: 'Mobile' }));
    expect(p.onNumberTypeChange).toHaveBeenCalledWith('mobile');
  });

  it('offers toll-free numbers only where the regulator allows them', async () => {
    const { unmount } = render(<NumberStep {...props({ country: 'NL' })} />);
    await userEvent.click(screen.getByRole('combobox', { name: t.search.numberTypeLabel }));
    expect(await screen.findByRole('option', { name: 'Mobile' })).toBeInTheDocument();
    expect(screen.queryByRole('option', { name: 'Toll-free' })).not.toBeInTheDocument();
    unmount();

    render(<NumberStep {...props({ country: 'GB' })} />);
    await userEvent.click(screen.getByRole('combobox', { name: t.search.numberTypeLabel }));
    expect(await screen.findByRole('option', { name: 'Toll-free' })).toBeInTheDocument();
  });

  it('does not ask for a city for a national number', () => {
    render(<NumberStep {...props({ numberType: 'national' })} />);
    expect(screen.queryByText('pick city')).not.toBeInTheDocument();
  });

  it('narrows local numbers to a city, or back to all of them', async () => {
    const p = props({ numberType: 'local' });
    render(<NumberStep {...p} />);
    await userEvent.click(screen.getByRole('button', { name: 'pick city' }));
    expect(p.onCityChange).toHaveBeenLastCalledWith(AMSTERDAM);
    await userEvent.click(screen.getByRole('button', { name: t.search.allCities }));
    expect(p.onCityChange).toHaveBeenLastCalledWith(null);
  });

  it('shows placeholder rows while it searches, and says so', async () => {
    render(<NumberStep {...props({ isSearching: true })} />);
    expect(await screen.findByText(t.search.searching)).toBeInTheDocument();
    expect(screen.queryByText(t.search.groupsTitle)).not.toBeInTheDocument();
  });

  it('shows an error when the search failed, with a retry', async () => {
    const p = props({ searchFailed: true });
    render(<NumberStep {...p} />);
    expect(screen.getByText(t.search.searchFailed)).toBeInTheDocument();
    await userEvent.click(within(screen.getByRole('alert')).getByRole('button'));
    expect(p.onRetrySearch).toHaveBeenCalledTimes(1);
  });

  it('lists fifty groups at first, and more on request', async () => {
    const groups = Array.from({ length: 60 }, (_, i) => group({ id: `g${i}`, areaName: `City ${i}` }));
    render(<NumberStep {...props({ result: { groups, numbers: [], canPickNumber: false } })} />);
    expect(screen.getAllByRole('heading', { level: 3 })).toHaveLength(50);
    await userEvent.click(screen.getByRole('button', { name: t.search.showMore }));
    expect(screen.getAllByRole('heading', { level: 3 })).toHaveLength(60);
    expect(screen.queryByRole('button', { name: t.search.showMore })).not.toBeInTheDocument();
  });

  it('shows the selected group on return, however far down the list it is', () => {
    const groups = Array.from({ length: 60 }, (_, i) => group({ id: `g${i}`, areaName: `City ${i}` }));
    render(
      <NumberStep
        {...props({ result: { groups, numbers: [], canPickNumber: false }, selectedGroup: groups[55]! })}
      />,
    );
    expect(screen.getByRole('button', { name: t.search.selectedGroup })).toBeInTheDocument();
  });

  it('says so when no group of this type is available', () => {
    render(<NumberStep {...props({ result: { groups: [], numbers: [], canPickNumber: false } })} />);
    expect(screen.getByText(t.search.noGroups)).toBeInTheDocument();
  });

  it('lists each group on one line, with its price and what it needs left out', async () => {
    const result: NumberSearchResult = {
      groups: [
        group({ features: ['voice', 'emergency'], restrictionMessage: 'Business only' }),
        group({ id: 'g2', areaName: null, prefix: '+30', registration: 'none', numberType: 'mobile' }),
        group({ id: 'g3', areaName: 'Rotterdam', prefix: null, registration: 'documents', monthlyPriceTokens: 1 }),
      ],
      numbers: [],
      canPickNumber: false,
    };
    const p = props({ result });
    render(<NumberStep {...p} />);

    const list = screen.getByRole('region', { name: t.search.groupsTitle });
    expect(within(list).getByRole('heading', { name: 'Amsterdam (+20)' })).toBeInTheDocument();
    expect(within(list).getByRole('heading', { name: `${t.search.anyArea} (+30)` })).toBeInTheDocument();
    expect(within(list).getByRole('heading', { name: 'Rotterdam' })).toBeInTheDocument();
    expect(within(list).getAllByText('250 credits (€2.50) a month')).toHaveLength(2);
    expect(within(list).getByText('1 credit (€0.01) a month')).toBeInTheDocument();
    expect(within(list).queryByText(t.search.needsDetails)).not.toBeInTheDocument();
    expect(within(list).queryByText(t.search.emergencyAvailable)).not.toBeInTheDocument();
    expect(within(list).queryByText('Business only')).not.toBeInTheDocument();

    const selectButtons = within(list).getAllByRole('button', { name: t.search.selectGroup });
    expect(selectButtons[1]).toHaveAccessibleDescription(`${t.search.anyArea} (+30)`);
    await userEvent.click(selectButtons[1]!);
    expect(p.onSelectGroup).toHaveBeenCalledWith(result.groups[1]);
  });

  it.each([
    ['none', t.search.needsNothing],
    ['details', t.search.needsDetails],
    ['documents', t.search.needsDocuments],
  ] as const)('says what the selected group needs (%s), under its row', (registration, needs) => {
    const selected = group({ registration, features: ['voice', 'emergency'], restrictionMessage: 'Business only' });
    render(
      <NumberStep
        {...props({
          result: { groups: [selected, group({ id: 'g2' })], numbers: [], canPickNumber: false },
          selectedGroup: selected,
        })}
      />,
    );
    expect(screen.getAllByText(needs)).toHaveLength(1);
    expect(screen.getAllByText(t.search.emergencyAvailable)).toHaveLength(1);
    expect(screen.getByText('Business only')).toBeInTheDocument();
  });

  it('marks the selected group and tells an any-number group what the person gets', () => {
    const selected = group();
    render(
      <NumberStep
        {...props({
          result: { groups: [selected], numbers: [], canPickNumber: false },
          selectedGroup: selected,
        })}
      />,
    );
    expect(screen.getByRole('button', { name: t.search.selectedGroup })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByText('You get a number in Amsterdam.')).toBeInTheDocument();
  });

  it('tells an any-number group without an area what the person gets', () => {
    const selected = group({ areaName: null });
    render(
      <NumberStep
        {...props({
          result: { groups: [selected], numbers: [], canPickNumber: false },
          selectedGroup: selected,
        })}
      />,
    );
    expect(screen.getByText(t.search.anyNumberNoArea)).toBeInTheDocument();
  });

  it('lets a number of the selected group be picked, and only that group', async () => {
    const selected = group();
    const p = props({
      result: { groups: [selected], numbers: NUMBERS, canPickNumber: true },
      selectedGroup: selected,
    });
    render(<NumberStep {...p} />);

    expect(screen.getByText(t.search.pickNumber)).toBeInTheDocument();
    expect(screen.getAllByRole('radio')).toHaveLength(2);
    expect(screen.queryByText('+31303333333')).not.toBeInTheDocument();
    expect(screen.queryByText('You get a number in Amsterdam.')).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole('radio', { name: '+31202222222' }));
    expect(p.onPick).toHaveBeenCalledWith(NUMBERS[1]);
  });

  it('shows how long the picked number is held', () => {
    const selected = group();
    render(
      <NumberStep
        {...props({
          result: { groups: [selected], numbers: NUMBERS, canPickNumber: true },
          selectedGroup: selected,
          picked: NUMBERS[0]!,
          reservation: { reservationId: 'res1', expiresAt: '2099-01-01T12:00:00Z' },
        })}
      />,
    );
    expect(screen.getByRole('radio', { name: '+31201111111' })).toBeChecked();
    expect(screen.getByText(/^Held for you until /)).toBeInTheDocument();
  });

  it('keeps a held number in the list when a newer search no longer offers it', () => {
    const selected = group();
    const held: AvailableDid = { id: 'n9', number: '31209999999', groupId: 'g1' };
    render(
      <NumberStep
        {...props({
          result: { groups: [selected], numbers: NUMBERS, canPickNumber: true },
          selectedGroup: selected,
          picked: held,
        })}
      />,
    );
    expect(screen.getAllByRole('radio')).toHaveLength(3);
    expect(screen.getByRole('radio', { name: '+31209999999' })).toBeChecked();
  });

  it('disables the numbers while one is being held', () => {
    const selected = group();
    render(
      <NumberStep
        {...props({
          result: { groups: [selected], numbers: NUMBERS, canPickNumber: true },
          selectedGroup: selected,
          isReserving: true,
        })}
      />,
    );
    expect(screen.getAllByRole('radio')[0]).toBeDisabled();
    expect(screen.getByRole('status')).toHaveTextContent(t.search.searching);
  });

  it('shows an error when the number could not be held', () => {
    const selected = group();
    render(
      <NumberStep
        {...props({
          result: { groups: [selected], numbers: NUMBERS, canPickNumber: true },
          selectedGroup: selected,
          reserveFailed: true,
        })}
      />,
    );
    expect(screen.getByText(t.search.reserveFailed)).toBeInTheDocument();
  });

  describe('on the plan’s bill', () => {
    const billing: NumberBilling = {
      payer: 'plan',
      hasPaymentMethod: true,
      pastDue: false,
      renewsAt: '2027-01-14T10:00:00.000Z',
    };
    const result = { groups: [group()], numbers: [], canPickNumber: false };

    it('prices the groups in euros before VAT', () => {
      render(<NumberStep {...props({ result: { ...result, billing } })} />);
      expect(screen.getByText('€2.50 a month')).toBeInTheDocument();
      expect(screen.getByText(t.search.pricesPlan)).toBeInTheDocument();
      expect(screen.queryByText(t.billing.planRequiredTitle)).not.toBeInTheDocument();
    });

    it('says a paid plan is needed before anyone registers for a number', () => {
      render(<NumberStep {...props({ result: { ...result, billing: { ...billing, payer: 'plan_required' } } })} />);
      expect(screen.getByText(t.billing.planRequiredTitle)).toBeInTheDocument();
      expect(screen.getByRole('link', { name: /^Open billing/ })).toHaveAttribute('href', '/settings/billing');
    });

    it('sends a person without billing access to an admin instead', () => {
      render(
        <NumberStep
          {...props({ result: { ...result, billing: { ...billing, pastDue: true } }, canManageBilling: false })}
        />,
      );
      expect(screen.getByText(t.billing.paymentOutstandingTitle)).toBeInTheDocument();
      expect(screen.getByText(t.billing.askAdmin, { exact: false })).toBeInTheDocument();
      expect(screen.queryByRole('link')).not.toBeInTheDocument();
    });
  });
});
