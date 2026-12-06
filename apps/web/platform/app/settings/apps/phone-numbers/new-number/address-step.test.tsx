import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type {
  CoverageCity,
  RegistrationAddress,
  RegistrationRequirement,
} from '@weldsuite/app-api-client/schemas/phone-number-registration';
import { en } from '@weldsuite/i18n/locales/en';

const mocks = vi.hoisted(() => ({
  addresses: vi.fn(),
  create: vi.fn(),
  toastSuccess: vi.fn(),
  toastError: vi.fn(),
}));

vi.mock('sonner', () => ({ toast: { success: mocks.toastSuccess, error: mocks.toastError } }));
vi.mock('@/hooks/queries/use-phone-number-registration-queries', () => ({
  useRegistrationAddresses: (identityId: string | null) => mocks.addresses(identityId),
  useCreateRegistrationAddress: () => ({ mutateAsync: mocks.create, isPending: false }),
}));
// The picker has its own tests: here it only hands a chosen city back.
vi.mock('./city-picker', () => ({
  CityPicker: ({
    value,
    onChange,
    invalid,
  }: {
    value: CoverageCity | null;
    onChange: (city: CoverageCity) => void;
    invalid?: boolean;
  }) => (
    <div>
      <span data-testid="picked-city">{value ? value.name : 'no city'}</span>
      <span data-testid="city-invalid">{invalid ? 'invalid' : 'valid'}</span>
      <button type="button" onClick={() => onChange({ id: 'city_ams', name: 'Amsterdam', areaId: 'area_020' })}>
        pick Amsterdam
      </button>
      <button type="button" onClick={() => onChange({ id: 'city_utr', name: 'Utrecht' })}>
        pick Utrecht
      </button>
    </div>
  ),
}));

import { AddressStep, type AddressStepProps } from './address-step';

const t = en.settings.phoneNumbers.newNumber.address;

function requirement(overrides: Partial<RegistrationRequirement> = {}): RegistrationRequirement {
  return {
    id: 'req_1',
    numberType: 'local',
    identityType: 'any',
    personalAreaLevel: 'world_wide',
    businessAreaLevel: 'world_wide',
    addressAreaLevel: 'world_wide',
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

function address(overrides: Partial<RegistrationAddress> = {}): RegistrationAddress {
  return {
    id: 'adr_1',
    identityId: 'idn_1',
    countryCode: 'NL',
    address: 'Damrak 1',
    cityName: 'Amsterdam',
    postalCode: '1012 LG',
    createdAt: '2026-01-01T00:00:00Z',
    ...overrides,
  };
}

function renderStep(props: Partial<AddressStepProps> = {}) {
  const onSelect = vi.fn();
  render(
    <AddressStep
      requirement={requirement()}
      identityId="idn_1"
      addressId={null}
      onSelect={onSelect}
      areaName={null}
      searchCity={null}
      {...props}
    />,
  );
  return { onSelect };
}

function listState(addresses: RegistrationAddress[], flags: { isLoading?: boolean; isError?: boolean } = {}) {
  mocks.addresses.mockReturnValue({ data: addresses, isLoading: false, isError: false, ...flags });
}

async function fillAddress(user: ReturnType<typeof userEvent.setup>, withCity = true) {
  await user.type(screen.getByLabelText(t.fields.address), ' Damrak 1 ');
  if (withCity) await user.type(screen.getByLabelText(t.fields.cityName), 'Amsterdam');
  await user.type(screen.getByLabelText(t.fields.postalCode), '1012 LG');
}

describe('AddressStep', () => {
  // jsdom has no pointer capture, which Radix Select reads when it opens.
  beforeAll(() => {
    Object.assign(Element.prototype, {
      hasPointerCapture: () => false,
      setPointerCapture: () => undefined,
      releasePointerCapture: () => undefined,
    });
  });

  beforeEach(() => {
    for (const mock of Object.values(mocks)) mock.mockReset();
    listState([]);
  });

  it('shows a spinner while the addresses load', () => {
    listState([], { isLoading: true });
    renderStep();
    expect(screen.queryByText(t.title)).not.toBeInTheDocument();
  });

  it('reads the addresses of the identity', () => {
    renderStep();
    expect(mocks.addresses).toHaveBeenCalledWith('idn_1');
  });

  it('asks for a first address when the identity has none, wherever it may be', () => {
    renderStep();
    expect(screen.getByText(t.title)).toBeInTheDocument();
    expect(screen.getByText(t.scopeAnywhere)).toBeInTheDocument();
    expect(screen.getByText(t.none)).toBeInTheDocument();
    expect(screen.getByRole('form', { name: t.createTitle })).toBeInTheDocument();
    // The country is a choice, starting at the number's country.
    expect(screen.getByRole('combobox')).toHaveTextContent('Netherlands');
    expect(screen.queryByText(t.existing)).not.toBeInTheDocument();
  });

  it('saves a new address with a typed city and selects it', async () => {
    const saved = address({ id: 'adr_new' });
    mocks.create.mockResolvedValue(saved);
    const user = userEvent.setup();
    const { onSelect } = renderStep();

    await fillAddress(user);
    await user.click(screen.getByRole('button', { name: t.save }));

    await waitFor(() => expect(onSelect).toHaveBeenCalledWith(saved));
    expect(mocks.create).toHaveBeenCalledWith({
      identityId: 'idn_1',
      countryCode: 'NL',
      address: 'Damrak 1',
      cityName: 'Amsterdam',
      postalCode: '1012 LG',
    });
    expect(mocks.toastSuccess).toHaveBeenCalledWith(t.saved);
  });

  it('lets the person change the country when the address can be anywhere', async () => {
    mocks.create.mockResolvedValue(address());
    const user = userEvent.setup();
    renderStep();

    await user.click(screen.getByRole('combobox'));
    await user.click(await screen.findByRole('option', { name: 'Germany' }));
    await fillAddress(user);
    await user.click(screen.getByRole('button', { name: t.save }));

    await waitFor(() => expect(mocks.create).toHaveBeenCalledWith(expect.objectContaining({ countryCode: 'DE' })));
  });

  it('tells the person when saving fails and selects nothing', async () => {
    mocks.create.mockRejectedValue(new Error('boom'));
    const user = userEvent.setup();
    const { onSelect } = renderStep();

    await fillAddress(user);
    await user.click(screen.getByRole('button', { name: t.save }));

    await waitFor(() => expect(mocks.toastError).toHaveBeenCalledWith(t.saveFailed));
    expect(onSelect).not.toHaveBeenCalled();
    expect(mocks.toastSuccess).not.toHaveBeenCalled();
  });

  it('shows the field errors and does not save an empty form', async () => {
    const user = userEvent.setup();
    renderStep();
    await user.click(screen.getByRole('button', { name: t.save }));

    expect(await screen.findAllByText(t.errors.required)).toHaveLength(3);
    expect(mocks.create).not.toHaveBeenCalled();
  });

  it('fixes the country, read-only, when the address must be in the number country', async () => {
    mocks.create.mockResolvedValue(address());
    const user = userEvent.setup();
    renderStep({ requirement: requirement({ addressAreaLevel: 'country' }) });

    expect(screen.getByText('The address must be in Netherlands.')).toBeInTheDocument();
    const country = screen.getByLabelText(t.fields.countryCode);
    expect(country).toHaveValue('Netherlands');
    expect(country).toHaveAttribute('readonly');
    expect(screen.queryByRole('combobox')).not.toBeInTheDocument();
    // A country-level address still has a free-text city.
    await fillAddress(user);
    await user.click(screen.getByRole('button', { name: t.save }));
    await waitFor(() => expect(mocks.create).toHaveBeenCalledWith(expect.objectContaining({ countryCode: 'NL' })));
  });

  it('names the number area in the hint for an area address and asks for a city from the list', () => {
    renderStep({ requirement: requirement({ addressAreaLevel: 'area' }), areaName: 'Amsterdam' });
    expect(screen.getByText('The address must be in the number’s area (Amsterdam).')).toBeInTheDocument();
    expect(screen.getByTestId('picked-city')).toHaveTextContent('no city');
    expect(screen.queryByLabelText(t.fields.cityName)).not.toBeInTheDocument();
  });

  it('names the country in the city hint when the number has no area', () => {
    renderStep({ requirement: requirement({ addressAreaLevel: 'city' }) });
    expect(screen.getByText('The address must be in the number’s city (Netherlands).')).toBeInTheDocument();
  });

  it('refuses to save an area address until a city is chosen', async () => {
    const user = userEvent.setup();
    renderStep({ requirement: requirement({ addressAreaLevel: 'area' }) });

    await user.type(screen.getByLabelText(t.fields.address), 'Damrak 1');
    await user.type(screen.getByLabelText(t.fields.postalCode), '1012 LG');
    await user.click(screen.getByRole('button', { name: t.save }));

    expect(await screen.findByRole('alert')).toHaveTextContent(t.errors.required);
    expect(screen.getByTestId('city-invalid')).toHaveTextContent('invalid');
    expect(mocks.create).not.toHaveBeenCalled();

    // Choosing a city clears the complaint.
    await user.click(screen.getByRole('button', { name: 'pick Utrecht' }));
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(screen.getByTestId('city-invalid')).toHaveTextContent('valid');
  });

  it('saves an area address with the chosen city and its area', async () => {
    mocks.create.mockResolvedValue(address());
    const user = userEvent.setup();
    renderStep({ requirement: requirement({ addressAreaLevel: 'area' }) });

    await user.type(screen.getByLabelText(t.fields.address), 'Damrak 1');
    await user.type(screen.getByLabelText(t.fields.postalCode), '1012 LG');
    await user.click(screen.getByRole('button', { name: 'pick Amsterdam' }));
    await user.click(screen.getByRole('button', { name: t.save }));

    await waitFor(() =>
      expect(mocks.create).toHaveBeenCalledWith({
        identityId: 'idn_1',
        countryCode: 'NL',
        address: 'Damrak 1',
        cityName: 'Amsterdam',
        postalCode: '1012 LG',
        cityId: 'city_ams',
        areaId: 'area_020',
      }),
    );
  });

  it('leaves the area out for a city the carrier gives none', async () => {
    mocks.create.mockResolvedValue(address());
    const user = userEvent.setup();
    renderStep({ requirement: requirement({ addressAreaLevel: 'city' }) });

    await user.type(screen.getByLabelText(t.fields.address), 'Neude 1');
    await user.type(screen.getByLabelText(t.fields.postalCode), '3512 AD');
    await user.click(screen.getByRole('button', { name: 'pick Utrecht' }));
    await user.click(screen.getByRole('button', { name: t.save }));

    await waitFor(() => expect(mocks.create).toHaveBeenCalled());
    const input = mocks.create.mock.calls[0]?.[0] as Record<string, unknown>;
    expect(input).toMatchObject({ cityId: 'city_utr', cityName: 'Utrecht' });
    expect(input).not.toHaveProperty('areaId');
  });

  it('starts an area address in the city the number was searched in', async () => {
    mocks.create.mockResolvedValue(address());
    const user = userEvent.setup();
    renderStep({
      requirement: requirement({ addressAreaLevel: 'city' }),
      searchCity: { id: 'city_ams', name: 'Amsterdam', areaId: 'area_020' },
    });
    expect(screen.getByTestId('picked-city')).toHaveTextContent('Amsterdam');

    await user.type(screen.getByLabelText(t.fields.address), 'Damrak 1');
    await user.type(screen.getByLabelText(t.fields.postalCode), '1012 LG');
    await user.click(screen.getByRole('button', { name: t.save }));
    await waitFor(() => expect(mocks.create).toHaveBeenCalledWith(expect.objectContaining({ cityId: 'city_ams' })));
  });

  it('prefills a free-text city from the searched city when the area does not matter', () => {
    renderStep({ searchCity: { id: 'city_ams', name: 'Amsterdam' } });
    expect(screen.getByLabelText(t.fields.cityName)).toHaveValue('Amsterdam');
  });

  describe('with addresses on the identity', () => {
    const nl = address({ id: 'adr_nl', address: 'Damrak 1', countryCode: 'NL' });
    const de = address({ id: 'adr_de', address: 'Unter den Linden 1', countryCode: 'DE', cityName: 'Berlin', postalCode: '10117' });

    it('lists every address when the address can be anywhere', () => {
      listState([nl, de]);
      renderStep();
      expect(screen.getByText(t.existing)).toBeInTheDocument();
      expect(screen.getByRole('radio', { name: /Damrak 1, 1012 LG Amsterdam/ })).toBeInTheDocument();
      expect(screen.getByRole('radio', { name: /Unter den Linden 1, 10117 Berlin/ })).toBeInTheDocument();
      expect(screen.queryByRole('form', { name: t.createTitle })).not.toBeInTheDocument();
      expect(screen.queryByText(t.none)).not.toBeInTheDocument();
    });

    it('lists only the addresses in the number country when the country is fixed', () => {
      listState([nl, de]);
      renderStep({ requirement: requirement({ addressAreaLevel: 'country' }) });
      expect(screen.getByRole('radio', { name: /Damrak 1/ })).toBeInTheDocument();
      expect(screen.queryByRole('radio', { name: /Unter den Linden/ })).not.toBeInTheDocument();
    });

    it('asks for a new address when none of them is in the required country', () => {
      listState([de]);
      renderStep({ requirement: requirement({ addressAreaLevel: 'country' }) });
      expect(screen.getByText(t.none)).toBeInTheDocument();
      expect(screen.getByRole('form', { name: t.createTitle })).toBeInTheDocument();
    });

    it('selects the address that is picked', async () => {
      listState([nl, de]);
      const user = userEvent.setup();
      const { onSelect } = renderStep();
      await user.click(screen.getByRole('radio', { name: /Unter den Linden 1/ }));
      expect(onSelect).toHaveBeenCalledWith(de);
    });

    it('opens the form from Add an address and closes it with Back', async () => {
      listState([nl]);
      const user = userEvent.setup();
      renderStep({ addressId: 'adr_nl' });

      await user.click(screen.getByRole('button', { name: t.createTitle }));
      expect(screen.getByRole('form', { name: t.createTitle })).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: t.createTitle })).not.toBeInTheDocument();

      await user.click(screen.getByRole('button', { name: en.settings.phoneNumbers.newNumber.nav.back }));
      expect(screen.queryByRole('form', { name: t.createTitle })).not.toBeInTheDocument();
    });

    it('selects a newly saved address and closes the form', async () => {
      listState([nl]);
      const saved = address({ id: 'adr_new' });
      mocks.create.mockResolvedValue(saved);
      const user = userEvent.setup();
      const { onSelect } = renderStep({ addressId: 'adr_nl' });

      await user.click(screen.getByRole('button', { name: t.createTitle }));
      await fillAddress(user);
      await user.click(screen.getByRole('button', { name: t.save }));

      await waitFor(() => expect(onSelect).toHaveBeenCalledWith(saved));
      await waitFor(() => expect(screen.queryByRole('form', { name: t.createTitle })).not.toBeInTheDocument());
    });
  });

  it('shows an error banner when the addresses cannot be loaded', () => {
    listState([], { isError: true });
    renderStep();
    expect(screen.getByText(t.saveFailed)).toBeInTheDocument();
  });

  it('lists the problems the carrier found for this step', () => {
    renderStep({ problems: [{ field: 'address', message: 'The street is missing' }] });
    expect(screen.getByText(en.settings.phoneNumbers.newNumber.check.problemsHere)).toBeInTheDocument();
    expect(screen.getByText('The street is missing')).toBeInTheDocument();
  });
});
