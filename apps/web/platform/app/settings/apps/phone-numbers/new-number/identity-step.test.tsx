import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type {
  RegistrationIdentity,
  RegistrationIdentityDetail,
  RegistrationRequirement,
} from '@weldsuite/app-api-client/schemas/phone-number-registration';
import { en } from '@weldsuite/i18n/locales/en';

const mocks = vi.hoisted(() => ({
  identities: vi.fn(),
  identity: vi.fn(),
  create: vi.fn(),
  update: vi.fn(),
  toastSuccess: vi.fn(),
  toastError: vi.fn(),
}));

vi.mock('sonner', () => ({ toast: { success: mocks.toastSuccess, error: mocks.toastError } }));
vi.mock('@/hooks/queries/use-phone-number-registration-queries', () => ({
  useRegistrationIdentities: () => mocks.identities(),
  useRegistrationIdentity: (id: string | null) => mocks.identity(id),
  useCreateRegistrationIdentity: () => ({ mutateAsync: mocks.create, isPending: false }),
  useUpdateRegistrationIdentity: () => ({ mutateAsync: mocks.update, isPending: false }),
}));

import { IdentityStep, type IdentityStepProps } from './identity-step';

const t = en.settings.phoneNumbers.newNumber.identity;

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

function identity(overrides: Partial<RegistrationIdentity> = {}): RegistrationIdentity {
  return {
    id: 'idn_1',
    identityType: 'personal',
    firstName: 'Ada',
    lastName: 'Lovelace',
    companyName: null,
    countryCode: 'NL',
    createdAt: '2026-01-01T00:00:00Z',
    ...overrides,
  };
}

function detail(overrides: Partial<RegistrationIdentityDetail> = {}): RegistrationIdentityDetail {
  return { ...identity(), phoneNumber: '31612345678', ...overrides };
}

function renderStep(props: Partial<IdentityStepProps> = {}) {
  const onSelect = vi.fn();
  const onIdentityTypeChange = vi.fn();
  render(
    <IdentityStep
      requirement={requirement()}
      identityId={null}
      identityType={null}
      onIdentityTypeChange={onIdentityTypeChange}
      onSelect={onSelect}
      {...props}
    />,
  );
  return { onSelect, onIdentityTypeChange };
}

function listState(identities: RegistrationIdentity[], flags: { isLoading?: boolean; isError?: boolean } = {}) {
  mocks.identities.mockReturnValue({ data: identities, isLoading: false, isError: false, ...flags });
}

describe('IdentityStep', () => {
  beforeEach(() => {
    for (const mock of Object.values(mocks)) mock.mockReset();
    listState([]);
    mocks.identity.mockReturnValue({ data: undefined, isLoading: false, isError: false });
  });

  it('shows a spinner while the identities load', () => {
    listState([], { isLoading: true });
    renderStep();
    expect(screen.queryByText(t.title)).not.toBeInTheDocument();
    expect(screen.queryByRole('form')).not.toBeInTheDocument();
  });

  it('asks for a new identity when the workspace has none', () => {
    renderStep();
    expect(screen.getByText(t.title)).toBeInTheDocument();
    expect(screen.getByRole('form', { name: t.createTitle })).toBeInTheDocument();
    expect(screen.queryByText(t.existing)).not.toBeInTheDocument();
    // Personal and business are both allowed, so the type is a choice.
    expect(screen.getByRole('radio', { name: t.personal })).toBeChecked();
    expect(screen.getByRole('radio', { name: t.business })).not.toBeChecked();
    expect(screen.getByLabelText(t.fields.firstName)).toBeInTheDocument();
    expect(screen.queryByLabelText(t.fields.companyName)).not.toBeInTheDocument();
  });

  it('reports the chosen identity type and shows the company field for a business', async () => {
    const user = userEvent.setup();
    const { onIdentityTypeChange } = renderStep();
    await user.click(screen.getByRole('radio', { name: t.business }));
    expect(onIdentityTypeChange).toHaveBeenCalledWith('business');
  });

  it('starts with the business type when the parent chose it', () => {
    renderStep({ identityType: 'business' });
    expect(screen.getByRole('radio', { name: t.business })).toBeChecked();
    expect(screen.getByLabelText(t.fields.companyName)).toBeInTheDocument();
  });

  it('offers no type choice when the requirement allows one type', () => {
    renderStep({ requirement: requirement({ identityType: 'business', businessAreaLevel: 'world_wide' }) });
    expect(screen.queryByText(t.typeLabel)).not.toBeInTheDocument();
    expect(screen.getByLabelText(t.fields.companyName)).toBeInTheDocument();
  });

  it('creates an identity and selects it', async () => {
    const created = identity({ id: 'idn_new' });
    mocks.create.mockResolvedValue(created);
    const user = userEvent.setup();
    const { onSelect } = renderStep();

    await user.type(screen.getByLabelText(t.fields.firstName), 'Ada');
    await user.type(screen.getByLabelText(t.fields.lastName), 'Lovelace');
    await user.type(screen.getByLabelText(t.fields.phoneNumber), '+31 6 1234 5678');
    await user.click(screen.getByRole('button', { name: t.save }));

    await waitFor(() => expect(onSelect).toHaveBeenCalledWith(created));
    expect(mocks.create).toHaveBeenCalledWith(
      expect.objectContaining({
        identityType: 'personal',
        firstName: 'Ada',
        lastName: 'Lovelace',
        phoneNumber: '31612345678',
      }),
    );
    expect(mocks.toastSuccess).toHaveBeenCalledWith(t.saved);
  });

  it('tells the person when saving fails and does not select anything', async () => {
    mocks.create.mockRejectedValue(new Error('boom'));
    const user = userEvent.setup();
    const { onSelect } = renderStep();

    await user.type(screen.getByLabelText(t.fields.firstName), 'Ada');
    await user.type(screen.getByLabelText(t.fields.lastName), 'Lovelace');
    await user.type(screen.getByLabelText(t.fields.phoneNumber), '31612345678');
    await user.click(screen.getByRole('button', { name: t.save }));

    await waitFor(() => expect(mocks.toastError).toHaveBeenCalledWith(t.saveFailed));
    expect(onSelect).not.toHaveBeenCalled();
    expect(mocks.toastSuccess).not.toHaveBeenCalled();
  });

  it('shows the field errors and does not save an incomplete form', async () => {
    const user = userEvent.setup();
    renderStep();
    await user.type(screen.getByLabelText(t.fields.phoneNumber), '12');
    await user.click(screen.getByRole('button', { name: t.save }));

    expect(await screen.findAllByText(t.errors.required)).toHaveLength(2);
    expect(await screen.findByText(t.errors.phone)).toBeInTheDocument();
    expect(mocks.create).not.toHaveBeenCalled();
  });

  it('asks for the mandatory fields of the requirement with the right input types', () => {
    renderStep({
      requirement: requirement({
        personalMandatoryFields: ['contact_email', 'birth_date', 'birth_country'],
      }),
    });
    expect(screen.getByLabelText(t.fields.contactEmail)).toHaveAttribute('type', 'email');
    expect(screen.getByLabelText(t.fields.phoneNumber)).toHaveAttribute('type', 'tel');
    expect(screen.getByLabelText(t.fields.birthDate)).toHaveAttribute('autocomplete', 'bday');
  });

  it('says which field the form cannot ask for', () => {
    renderStep({ requirement: requirement({ personalMandatoryFields: ['birth_country'] }) });
    expect(screen.getByText(/The carrier also asks for: birth_country\./)).toBeInTheDocument();
  });

  it('shows no unsupported-fields note when every field has an input', () => {
    renderStep();
    expect(screen.queryByText(/The carrier also asks for/)).not.toBeInTheDocument();
  });

  it('notes that the identity must be in the number country and fills the country in', async () => {
    mocks.create.mockResolvedValue(identity());
    const user = userEvent.setup();
    renderStep({
      requirement: requirement({
        identityType: 'personal',
        personalAreaLevel: 'country',
        personalMandatoryFields: ['country'],
      }),
    });
    expect(screen.getByText('The identity must be in Netherlands.')).toBeInTheDocument();
    const country = screen.getByLabelText(t.fields.countryCode);
    expect(country).toHaveValue('NL');
    expect(country).toHaveAttribute('readonly');
    expect(country).toHaveAttribute('maxlength', '2');

    await user.type(screen.getByLabelText(t.fields.firstName), 'Ada');
    await user.type(screen.getByLabelText(t.fields.lastName), 'Lovelace');
    await user.type(screen.getByLabelText(t.fields.phoneNumber), '31612345678');
    await user.click(screen.getByRole('button', { name: t.save }));
    await waitFor(() => expect(mocks.create).toHaveBeenCalledWith(expect.objectContaining({ countryCode: 'NL' })));
  });

  describe('with identities in the workspace', () => {
    const personalNl = identity({ id: 'idn_nl', firstName: 'Ada', lastName: 'Lovelace', countryCode: 'NL' });
    const personalDe = identity({ id: 'idn_de', firstName: 'Hans', lastName: 'Muller', countryCode: 'DE' });
    const personalNoCountry = identity({ id: 'idn_none', firstName: 'Nora', lastName: 'None', countryCode: null });
    const business = identity({
      id: 'idn_biz',
      identityType: 'business',
      firstName: 'Bo',
      lastName: 'Boss',
      companyName: 'Acme',
      countryCode: 'NL',
    });

    it('lists only identities of an allowed type and, when the country is fixed, in that country', () => {
      listState([personalNl, personalDe, personalNoCountry, business]);
      renderStep({
        requirement: requirement({ identityType: 'personal', personalAreaLevel: 'country' }),
      });
      expect(screen.getByText(t.existing)).toBeInTheDocument();
      expect(screen.getByRole('radio', { name: /Ada Lovelace/ })).toBeInTheDocument();
      expect(screen.getByRole('radio', { name: /Nora None/ })).toBeInTheDocument();
      expect(screen.queryByRole('radio', { name: /Hans Muller/ })).not.toBeInTheDocument();
      expect(screen.queryByRole('radio', { name: /Acme/ })).not.toBeInTheDocument();
      // An identity can be used, so the form waits behind "Add an identity".
      expect(screen.queryByRole('form', { name: t.createTitle })).not.toBeInTheDocument();
    });

    it('lists identities of any country when the country is not fixed, with the company name for a business', () => {
      listState([personalNl, personalDe, business]);
      renderStep();
      expect(screen.getByRole('radio', { name: /Hans Muller/ })).toBeInTheDocument();
      expect(screen.getByRole('radio', { name: 'Acme (Bo Boss) Business · NL' })).toBeInTheDocument();
    });

    it('selects the identity that is picked', async () => {
      listState([personalNl, personalDe]);
      const user = userEvent.setup();
      const { onSelect } = renderStep();
      await user.click(screen.getByRole('radio', { name: /Hans Muller/ }));
      expect(onSelect).toHaveBeenCalledWith(personalDe);
    });

    it('shows Edit only once an identity is selected', () => {
      listState([personalNl]);
      renderStep({ identityId: null });
      expect(screen.queryByRole('button', { name: t.edit })).not.toBeInTheDocument();
    });

    it('opens the create form from Add an identity and goes back to the list with Back', async () => {
      listState([personalNl]);
      const user = userEvent.setup();
      renderStep({ identityId: 'idn_nl' });

      await user.click(screen.getByRole('button', { name: t.createTitle }));
      expect(screen.getByRole('form', { name: t.createTitle })).toBeInTheDocument();
      // The add button hides while the form is open.
      expect(screen.queryByRole('button', { name: t.createTitle })).not.toBeInTheDocument();

      await user.click(screen.getByRole('button', { name: en.settings.phoneNumbers.newNumber.nav.back }));
      expect(screen.queryByRole('form', { name: t.createTitle })).not.toBeInTheDocument();
      expect(screen.getByRole('button', { name: t.createTitle })).toBeInTheDocument();
    });

    it('selects a newly created identity and returns to the list', async () => {
      listState([personalNl]);
      const created = identity({ id: 'idn_new', firstName: 'Grace', lastName: 'Hopper' });
      mocks.create.mockResolvedValue(created);
      const user = userEvent.setup();
      const { onSelect } = renderStep({ identityId: 'idn_nl' });

      await user.click(screen.getByRole('button', { name: t.createTitle }));
      await user.type(screen.getByLabelText(t.fields.firstName), 'Grace');
      await user.type(screen.getByLabelText(t.fields.lastName), 'Hopper');
      await user.type(screen.getByLabelText(t.fields.phoneNumber), '31612345678');
      await user.click(screen.getByRole('button', { name: t.save }));

      await waitFor(() => expect(onSelect).toHaveBeenCalledWith(created));
      await waitFor(() => expect(screen.queryByRole('form', { name: t.createTitle })).not.toBeInTheDocument());
    });

    it('shows a spinner while the identity to edit loads', async () => {
      listState([personalNl]);
      mocks.identity.mockReturnValue({ data: undefined, isLoading: true, isError: false });
      const user = userEvent.setup();
      renderStep({ identityId: 'idn_nl' });
      await user.click(screen.getByRole('button', { name: t.edit }));
      expect(mocks.identity).toHaveBeenCalledWith('idn_nl');
      expect(screen.queryByRole('form')).not.toBeInTheDocument();
      expect(screen.queryByText(t.existing)).not.toBeInTheDocument();
    });

    it('says when the identity to edit cannot be loaded', async () => {
      listState([personalNl]);
      mocks.identity.mockReturnValue({ data: undefined, isLoading: false, isError: true });
      const user = userEvent.setup();
      renderStep({ identityId: 'idn_nl' });
      await user.click(screen.getByRole('button', { name: t.edit }));
      expect(screen.getByText(t.loadFailed)).toBeInTheDocument();
      expect(screen.queryByRole('form')).not.toBeInTheDocument();
    });

    it('edits the identity filled in from the carrier and keeps its type', async () => {
      listState([personalNl]);
      mocks.identity.mockReturnValue({ data: detail({ id: 'idn_nl' }), isLoading: false, isError: false });
      const updated = identity({ id: 'idn_nl', lastName: 'King' });
      mocks.update.mockResolvedValue(updated);
      const user = userEvent.setup();
      const { onSelect } = renderStep({ identityId: 'idn_nl' });

      await user.click(screen.getByRole('button', { name: t.edit }));
      expect(screen.getByRole('form', { name: t.editTitle })).toBeInTheDocument();
      expect(screen.getByLabelText(t.fields.firstName)).toHaveValue('Ada');
      expect(screen.getByLabelText(t.fields.phoneNumber)).toHaveValue('31612345678');

      const lastName = screen.getByLabelText(t.fields.lastName);
      await user.clear(lastName);
      await user.type(lastName, 'King');
      await user.click(screen.getByRole('button', { name: t.save }));

      await waitFor(() => expect(onSelect).toHaveBeenCalledWith(updated));
      expect(mocks.update).toHaveBeenCalledWith({
        id: 'idn_nl',
        input: expect.objectContaining({ lastName: 'King', identityType: undefined }),
      });
      expect(mocks.create).not.toHaveBeenCalled();
      expect(mocks.toastSuccess).toHaveBeenCalledWith(t.saved);
    });

    it('returns to the list from the edit form with Back and reports a failed edit', async () => {
      listState([personalNl]);
      mocks.identity.mockReturnValue({ data: detail({ id: 'idn_nl' }), isLoading: false, isError: false });
      mocks.update.mockRejectedValue(new Error('boom'));
      const user = userEvent.setup();
      const { onSelect } = renderStep({ identityId: 'idn_nl' });

      await user.click(screen.getByRole('button', { name: t.edit }));
      await user.click(screen.getByRole('button', { name: t.save }));
      await waitFor(() => expect(mocks.toastError).toHaveBeenCalledWith(t.saveFailed));
      expect(onSelect).not.toHaveBeenCalled();

      await user.click(screen.getByRole('button', { name: en.settings.phoneNumbers.newNumber.nav.back }));
      expect(screen.getByText(t.existing)).toBeInTheDocument();
    });
  });

  it('shows a banner when the identity list cannot be loaded, and still offers the form', () => {
    listState([], { isError: true });
    renderStep();
    expect(screen.getByText(t.loadFailed)).toBeInTheDocument();
    expect(screen.getByRole('form', { name: t.createTitle })).toBeInTheDocument();
  });

  it('lists the problems the carrier found for this step', () => {
    renderStep({ problems: [{ field: 'first_name', message: 'First name is too short' }] });
    expect(screen.getByText(en.settings.phoneNumbers.newNumber.check.problemsHere)).toBeInTheDocument();
    expect(screen.getByText('First name is too short')).toBeInTheDocument();
  });
});
