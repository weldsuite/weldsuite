import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { AccountingEntity } from '@/lib/api/domains/weldbooks';
import type { JurisdictionSummary } from '@/lib/weldbooks/jurisdiction';
import { en } from '@weldsuite/i18n/locales/en';

const mocks = vi.hoisted(() => ({
  entity: undefined as unknown,
  updateEntity: vi.fn(),
  applyTaxLines: vi.fn(),
  toastSuccess: vi.fn(),
  toastError: vi.fn(),
  canRevealTaxIds: true,
  canReadLegalEntities: false,
  search: {} as { tab?: string },
  navigate: vi.fn(),
}));

vi.mock('@/components/shared/unsaved-changes-guard', () => ({ UnsavedChangesGuard: () => null }));
vi.mock('@tanstack/react-router', () => ({
  useParams: () => ({ id: 'ent_us' }),
  useSearch: () => mocks.search,
  useNavigate: () => mocks.navigate,
  Link: ({ children, to, ...rest }: { children: React.ReactNode; to: string }) => (
    <a href={to} {...rest}>
      {children}
    </a>
  ),
}));
vi.mock('sonner', () => ({ toast: { success: mocks.toastSuccess, error: mocks.toastError } }));
vi.mock('@weldsuite/permissions/react', () => ({
  useCan: (permission: string) => {
    if (permission === 'tax_ids:reveal') return mocks.canRevealTaxIds;
    if (permission === 'legal_entities:read') return mocks.canReadLegalEntities;
    return true;
  },
}));
vi.mock('@/hooks/queries/use-accounting-queries', () => ({
  useAccountingEntity: () => ({ data: mocks.entity, isLoading: false, isError: false, refetch: vi.fn() }),
  useAccountingJurisdictions: () => ({ data: jurisdictions }),
  useUpdateAccountingEntity: () => ({ mutateAsync: mocks.updateEntity, isPending: false }),
  useApplyTaxLines: () => ({ mutateAsync: mocks.applyTaxLines, isPending: false }),
  useTaxLineCatalog: () => ({ data: undefined }),
}));
vi.mock('@/lib/weldbooks/use-jurisdiction', () => ({
  useTerminologyLabels: () => ({ taxId: 'EIN', registrationId: 'State registration number' }),
}));
vi.mock('@/lib/api/domains/weldbooks', () => ({ accountingApi: { revealEntitySsn: vi.fn() } }));
vi.mock('./components/lock-dates-card', () => ({ LockDatesCard: () => <div data-testid="lock-dates" /> }));
vi.mock('./components/numbering-card', () => ({ NumberingCard: () => <div data-testid="numbering" /> }));
vi.mock('./components/lock-exceptions-card', () => ({ LockExceptionsCard: () => <div data-testid="lock-exceptions" /> }));
vi.mock('@/app/weldbooks/settings/entity-settings', () => ({
  WeldbooksEntitySettings: ({ entity, features }: { entity: { id: string }; features: { salesTax: boolean } }) => (
    <div data-testid="weldbooks-settings" data-entity={entity.id} data-sales-tax={String(features.salesTax)} />
  ),
}));
vi.mock('@/lib/i18n/provider', async () => {
  const { en } = await import('@weldsuite/i18n/locales/en');
  return { useI18n: () => ({ t: en, language: 'en' }) };
});

import EditEntityPage from './edit-page';

const usEntityTypes = [
  {
    type: 'multi_member_llc',
    label: 'LLC with two or more members',
    description: '',
    minOwners: 2,
    defaultClassification: 'partnership',
    classifications: [
      { value: 'partnership', form: 'f1065', formLabel: 'Form 1065' },
      { value: 's_corp', form: 'f1120s', formLabel: 'Form 1120-S' },
    ],
  },
  {
    type: 'c_corp',
    label: 'C corporation',
    description: '',
    minOwners: 1,
    defaultClassification: 'c_corp',
    classifications: [{ value: 'c_corp', form: 'f1120', formLabel: 'Form 1120' }],
  },
];

const features = {
  vatReturn: false,
  icp: false,
  xafExport: false,
  smallBusinessScheme: false,
  gstReturn: false,
  salesTax: true,
  form1099: true,
  brTaxReturn: false,
  fiscalDocuments: false,
  spedEcd: false,
};

const jurisdictions: JurisdictionSummary[] = [
  {
    code: 'US',
    name: 'United States',
    defaultLocale: 'en-US',
    defaultCurrency: 'USD',
    features,
    terminology: { tax: 'sales_tax', taxId: 'ein', registrationId: 'state_id', supplier: 'vendor', creditNote: 'credit_memo' },
    entityTypes: usEntityTypes,
  },
  {
    code: 'NL',
    name: 'Netherlands',
    defaultLocale: 'nl-NL',
    defaultCurrency: 'EUR',
    features: { ...features, salesTax: false, form1099: false, vatReturn: true },
    terminology: { tax: 'vat', taxId: 'vat_number', registrationId: 'kvk', supplier: 'supplier', creditNote: 'credit_note' },
  },
];

const usEntity: AccountingEntity = {
  id: 'ent_us',
  name: 'Acme',
  legalName: 'Acme LLC',
  entityType: 'multi_member_llc',
  taxClassification: 'partnership',
  dba: 'Acme Co',
  accountingMethod: 'cash',
  jurisdictionCode: 'US',
  baseCurrency: 'USD',
  timezone: 'America/Chicago',
  fiscalYearStart: 7,
  fiscalYearConfig: null,
  hasSsn: true,
  ssnLast4: '6789',
  taxIdentifiers: { einOrSsn: '12-3456789', vatNumber: '12-3456789', registrationNumber: 'TX-99' },
  address: { line1: '1 Main St', city: 'Austin', state: 'TX', postalCode: '78701', country: 'US' },
};

beforeAll(() => {
  Element.prototype.hasPointerCapture = () => false;
  Element.prototype.setPointerCapture = () => {};
  Element.prototype.releasePointerCapture = () => {};
});

describe('EditEntityPage tabs', () => {
  beforeEach(() => {
    mocks.entity = usEntity;
    mocks.search = {};
    mocks.navigate.mockReset();
  });

  it('opens on the details tab, without the WeldBooks settings', () => {
    render(<EditEntityPage />);

    expect(screen.getByRole('textbox', { name: 'Website' })).toBeInTheDocument();
    expect(screen.getByTestId('lock-dates')).toBeInTheDocument();
    expect(screen.queryByTestId('weldbooks-settings')).not.toBeInTheDocument();
  });

  it('shows the WeldBooks settings of this entity on the WeldBooks tab, without the details form', () => {
    mocks.search = { tab: 'weldbooks' };
    render(<EditEntityPage />);

    const settings = screen.getByTestId('weldbooks-settings');
    expect(settings).toHaveAttribute('data-entity', 'ent_us');
    // The features of the entity's own jurisdiction, not of the entity selected in WeldBooks.
    expect(settings).toHaveAttribute('data-sales-tax', 'true');
    // Hidden, not unmounted: unsaved changes are kept for the way back.
    expect(screen.queryByRole('button', { name: 'Save changes' })).not.toBeInTheDocument();
    expect(screen.getByTestId('lock-dates')).not.toBeVisible();
    expect(screen.getByText(en.accounting.entityEdit.weldbooksDescription)).toBeInTheDocument();
  });

  it('names the WeldBooks tab in the URL and leaves the details tab out', async () => {
    const user = userEvent.setup();
    const { unmount } = render(<EditEntityPage />);

    expect(screen.getByRole('tab', { name: 'Details' })).toHaveAttribute('aria-selected', 'true');
    await user.click(screen.getByRole('tab', { name: 'WeldBooks' }));
    expect(mocks.navigate).toHaveBeenLastCalledWith({
      to: '/settings/entities/$id/edit',
      params: { id: 'ent_us' },
      search: { tab: 'weldbooks' },
    });
    unmount();

    mocks.search = { tab: 'weldbooks' };
    render(<EditEntityPage />);
    expect(screen.getByRole('tab', { name: 'WeldBooks' })).toHaveAttribute('aria-selected', 'true');
    await user.click(screen.getByRole('tab', { name: 'Details' }));
    expect(mocks.navigate).toHaveBeenLastCalledWith({
      to: '/settings/entities/$id/edit',
      params: { id: 'ent_us' },
      search: {},
    });
  });
});

describe('EditEntityPage (US entity)', () => {
  beforeEach(() => {
    mocks.entity = usEntity;
    mocks.search = {};
    mocks.canRevealTaxIds = true;
    mocks.updateEntity.mockReset();
    mocks.applyTaxLines.mockReset();
    mocks.toastSuccess.mockReset();
    mocks.toastError.mockReset();
    mocks.updateEntity.mockResolvedValue({ data: { ...usEntity } });
  });

  it('shows the legal form, EIN, accounting method and fiscal year of the entity', () => {
    render(<EditEntityPage />);

    expect(screen.getByRole('combobox', { name: 'Entity type' })).toHaveTextContent('LLC with two or more members');
    expect(screen.getByRole('combobox', { name: 'Tax classification' })).toHaveTextContent('Partnership — Form 1065');
    expect(screen.getByRole('textbox', { name: 'EIN' })).toHaveValue('12-3456789');
    expect(screen.getByRole('textbox', { name: 'State tax ID' })).toHaveValue('TX-99');
    expect(screen.getByLabelText('Doing business as (DBA)')).toHaveValue('Acme Co');
    expect(screen.getByRole('combobox', { name: 'Accounting method' })).toHaveTextContent('Cash');
    expect(screen.getByRole('combobox', { name: 'Starts in' })).toHaveTextContent('July');
    expect(screen.getByRole('combobox', { name: 'Time zone' })).toHaveTextContent('Central Time (Chicago)');
    // The stored SSN is masked, and this member may reveal it.
    expect(screen.getByTestId('ssn-display')).toHaveTextContent('•••-••-6789');
    expect(screen.getByRole('button', { name: 'Reveal' })).toBeInTheDocument();
    // The state comes from the picker, and the generic tax identifier card is replaced by the US one.
    expect(screen.getByRole('combobox', { name: 'State' })).toHaveTextContent('Texas (TX)');
    expect(screen.getAllByText('Tax identifiers')).toHaveLength(1);
  });

  it('treats the address of a US entity without a country as a US address, so the state is a picker', () => {
    mocks.entity = { ...usEntity, address: { line1: '1 Main St', state: 'TX' } };
    render(<EditEntityPage />);
    expect(screen.getByRole('combobox', { name: 'State' })).toHaveTextContent('Texas (TX)');
    expect(screen.getByRole('combobox', { name: 'Country' })).toHaveTextContent('United States');
  });

  it('offers no reveal button without the tax_ids:reveal permission', () => {
    mocks.canRevealTaxIds = false;
    render(<EditEntityPage />);
    expect(screen.queryByRole('button', { name: 'Reveal' })).not.toBeInTheDocument();
    expect(screen.getByTestId('ssn-display')).toHaveTextContent('•••-••-6789');
  });

  it('saves only what changed in the tax identifiers and sends the US setup', async () => {
    const user = userEvent.setup();
    render(<EditEntityPage />);

    // The save bar shows only once something changes.
    expect(screen.queryByRole('button', { name: 'Save changes' })).not.toBeInTheDocument();
    await user.type(screen.getByRole('textbox', { name: 'Website' }), 'https://acme.test');
    await user.click(screen.getByRole('button', { name: 'Save changes' }));

    await waitFor(() => expect(mocks.updateEntity).toHaveBeenCalledTimes(1));
    const { id, data } = mocks.updateEntity.mock.calls[0][0];
    expect(id).toBe('ent_us');
    expect(data).toMatchObject({
      name: 'Acme',
      legalName: 'Acme LLC',
      entityType: 'multi_member_llc',
      taxClassification: 'partnership',
      dba: 'Acme Co',
      accountingMethod: 'cash',
      fiscalYearStart: 7,
      timezone: 'America/Chicago',
    });
    // The form knows fewer address fields than the company does, so an address nobody edited stays out of it.
    expect(data).not.toHaveProperty('address');
    // Neither the EIN nor the state ID changed, and no SSN was typed.
    expect(data).not.toHaveProperty('taxIdentifiers');
    expect(data).not.toHaveProperty('ssn');
    expect(mocks.toastSuccess).toHaveBeenCalledWith('Entity updated');
  });

  it('sends a changed EIN, a removed SSN and a 52–53-week year', async () => {
    const user = userEvent.setup();
    render(<EditEntityPage />);

    const ein = screen.getByRole('textbox', { name: 'EIN' });
    await user.clear(ein);
    await user.type(ein, '987654321');
    await user.click(screen.getByRole('button', { name: 'Remove' }));
    await user.click(screen.getByRole('combobox', { name: 'Fiscal year' }));
    await user.click(await screen.findByRole('option', { name: '52–53 weeks' }));
    await user.click(screen.getByRole('button', { name: 'Save changes' }));

    await waitFor(() => expect(mocks.updateEntity).toHaveBeenCalledTimes(1));
    const { data } = mocks.updateEntity.mock.calls[0][0];
    expect(data.taxIdentifiers).toEqual({ einOrSsn: '98-7654321' });
    expect(data.ssn).toBeNull();
    expect(data.fiscalYearConfig).toEqual({ type: 'fifty_two_fifty_three', endMonth: 12, weekday: 0, rule: 'last' });
    expect(data.fiscalYearStart).toBe(1);
  });

  it('blocks an invalid EIN before it reaches the server', async () => {
    const user = userEvent.setup();
    render(<EditEntityPage />);
    const ein = screen.getByRole('textbox', { name: 'EIN' });
    await user.clear(ein);
    await user.type(ein, '12345');
    await user.click(screen.getByRole('button', { name: 'Save changes' }));

    expect(await screen.findByText('Enter the EIN as XX-XXXXXXX (9 digits)')).toBeInTheDocument();
    expect(mocks.updateEntity).not.toHaveBeenCalled();
  });

  it('offers to remap the tax lines when the change moved the entity to another return', async () => {
    const user = userEvent.setup();
    mocks.updateEntity.mockResolvedValue({
      data: { ...usEntity, taxClassification: 's_corp', taxLineRemapNeeded: true },
    });
    mocks.applyTaxLines.mockResolvedValue({
      data: {
        form: 'f1120s',
        formLabel: 'Form 1120-S',
        taxYear: 2026,
        updated: 2,
        unchanged: 30,
        keptOverrides: 1,
        changes: [{ accountId: 'acc_1', code: '6100', name: 'Advertising', from: 'f1065.20', to: 'f1120s.16' }],
        unmapped: [{ accountId: 'acc_2', code: '6900', name: 'Miscellaneous' }],
      },
    });
    render(<EditEntityPage />);

    await user.click(screen.getByRole('combobox', { name: 'Tax classification' }));
    await user.click(await screen.findByRole('option', { name: 'S corporation — Form 1120-S' }));
    await user.click(screen.getByRole('button', { name: 'Save changes' }));

    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText('Remap tax lines?')).toBeInTheDocument();
    expect(dialog).toHaveTextContent('This entity now files Form 1120-S.');
    expect(mocks.applyTaxLines).not.toHaveBeenCalled();

    await user.click(within(dialog).getByRole('checkbox'));
    await user.click(within(dialog).getByRole('button', { name: 'Remap tax lines' }));

    await waitFor(() => expect(mocks.applyTaxLines).toHaveBeenCalledWith({ entityId: 'ent_us', data: { overwrite: true } }));
    expect(await screen.findByText('Tax lines remapped')).toBeInTheDocument();
    expect(screen.getByText('2 updated, 30 unchanged, 1 kept as you set them.')).toBeInTheDocument();
    expect(screen.getByText('Advertising')).toBeInTheDocument();
    expect(screen.getByText(/Without a tax line \(1\)/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Open tax line mapping' })).toHaveAttribute('href', '/weldbooks/accounts/tax-lines');
  });

  it('does not open the remap dialog when the return stayed the same', async () => {
    const user = userEvent.setup();
    render(<EditEntityPage />);
    await user.type(screen.getByRole('textbox', { name: 'Website' }), 'https://acme.test');
    await user.click(screen.getByRole('button', { name: 'Save changes' }));
    await waitFor(() => expect(mocks.updateEntity).toHaveBeenCalled());
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });
});

describe('EditEntityPage (company details)', () => {
  beforeEach(() => {
    mocks.entity = usEntity;
    mocks.search = {};
    mocks.updateEntity.mockReset();
    mocks.updateEntity.mockResolvedValue({ data: { ...usEntity } });
  });

  it('sends the address once it is edited', async () => {
    const user = userEvent.setup();
    render(<EditEntityPage />);
    const city = screen.getByRole('textbox', { name: 'City' });
    await user.clear(city);
    await user.type(city, 'Dallas');
    await user.click(screen.getByRole('button', { name: 'Save changes' }));
    await waitFor(() => expect(mocks.updateEntity).toHaveBeenCalledTimes(1));
    expect(mocks.updateEntity.mock.calls[0][0].data.address).toMatchObject({ city: 'Dallas', state: 'TX' });
  });

  it('sends people who can open the company to it, instead of offering a second address form', async () => {
    mocks.canReadLegalEntities = true;
    try {
      const user = userEvent.setup();
      render(<EditEntityPage />);
      expect(screen.queryByRole('textbox', { name: 'City' })).not.toBeInTheDocument();
      expect(screen.queryByRole('textbox', { name: 'Website' })).not.toBeInTheDocument();
      expect(screen.getByRole('link', { name: en.accounting.entityEdit.openLegalEntity })).toHaveAttribute(
        'href',
        '/settings/legal-entities/$id',
      );
      await user.type(screen.getByLabelText('Doing business as (DBA)'), ' Inc');
      await user.click(screen.getByRole('button', { name: 'Save changes' }));
      await waitFor(() => expect(mocks.updateEntity).toHaveBeenCalledTimes(1));
      const { data } = mocks.updateEntity.mock.calls[0][0];
      expect(data).not.toHaveProperty('address');
      expect(data).not.toHaveProperty('website');
      expect(data).not.toHaveProperty('email');
    } finally {
      mocks.canReadLegalEntities = false;
    }
  });
});

describe('EditEntityPage (non-US entity)', () => {
  it('keeps the existing form without the US cards', () => {
    mocks.entity = {
      id: 'ent_nl',
      name: 'Weld BV',
      entityType: 'bv',
      jurisdictionCode: 'NL',
      baseCurrency: 'EUR',
      fiscalYearStart: 1,
      taxIdentifiers: { vatNumber: 'NL123456789B01' },
    } satisfies AccountingEntity;
    render(<EditEntityPage />);

    expect(screen.queryByRole('combobox', { name: 'Tax classification' })).not.toBeInTheDocument();
    expect(screen.queryByText('Legal form and tax return')).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Doing business as (DBA)')).not.toBeInTheDocument();
    expect(screen.queryByTestId('fiscal-year-preview')).not.toBeInTheDocument();
    expect(screen.getByRole('combobox', { name: 'Entity type' })).toBeInTheDocument();
    expect(screen.getByRole('combobox', { name: 'Fiscal year starts in' })).toBeInTheDocument();
    expect(screen.getByRole('combobox', { name: 'Fiscal year starts in' })).toBeEnabled();
    expect(screen.queryByTestId('fiscal-year-locked')).not.toBeInTheDocument();
  });

  const nlEntity = {
    id: 'ent_nl',
    name: 'Weld BV',
    entityType: 'bv',
    jurisdictionCode: 'NL',
    baseCurrency: 'EUR',
    fiscalYearStart: 1,
    taxIdentifiers: { vatNumber: 'NL123456789B01' },
  } satisfies AccountingEntity;
  const ownerNumber = 'Omzetbelastingnummer (sole traders)';

  it('asks only a sole trader for the omzetbelastingnummer, and stores a valid one', async () => {
    const user = userEvent.setup();
    mocks.updateEntity.mockReset();
    mocks.entity = nlEntity;
    const { unmount } = render(<EditEntityPage />);
    expect(screen.queryByLabelText(ownerNumber)).not.toBeInTheDocument();
    unmount();

    const soleTrader = { ...nlEntity, entityType: 'sole' } satisfies AccountingEntity;
    mocks.entity = soleTrader;
    mocks.updateEntity.mockResolvedValue({ data: { ...soleTrader, hasSsn: true, ssnLast4: 'B01' } });
    render(<EditEntityPage />);
    const input = screen.getByLabelText(ownerNumber);
    // The VAT ID of the invoices is another number, and fails the check.
    await user.type(input, 'NL123456789B01');
    await user.click(screen.getByRole('button', { name: 'Save changes' }));
    expect(await screen.findByText(en.weldbooksNl.soleTrader.numberInvalid)).toBeInTheDocument();
    expect(mocks.updateEntity).not.toHaveBeenCalled();

    await user.clear(input);
    await user.type(input, 'nl1234.56.782.b01');
    await user.click(screen.getByRole('button', { name: 'Save changes' }));
    await waitFor(() => expect(mocks.updateEntity).toHaveBeenCalled());
    expect(mocks.updateEntity.mock.calls[0]?.[0].data.ssn).toBe('123456782B01');
    // What was typed does not stay in the form.
    await waitFor(() => expect(screen.getByLabelText(ownerNumber)).toHaveValue(''));
    // Renders the page twice and types two numbers: over 5 s on a busy CI runner.
  }, 20_000);

  it('shows a stored omzetbelastingnummer masked and removes it', async () => {
    const user = userEvent.setup();
    const stored = { ...nlEntity, entityType: 'sole', hasSsn: true, ssnLast4: 'B01' } satisfies AccountingEntity;
    mocks.entity = stored;
    mocks.updateEntity.mockReset().mockResolvedValue({ data: stored });
    render(<EditEntityPage />);
    expect(screen.getByTestId('ssn-display')).toHaveTextContent('•••••••••B01');
    await user.click(screen.getByRole('button', { name: 'Remove' }));
    await user.click(screen.getByRole('button', { name: 'Save changes' }));
    await waitFor(() => expect(mocks.updateEntity).toHaveBeenCalled());
    expect(mocks.updateEntity.mock.calls[0]?.[0].data.ssn).toBeNull();
  });

  it('locks the fiscal year start, with the reason, once the entity has posted transactions', () => {
    mocks.entity = { ...nlEntity, hasPostings: true, baseSettingsLocked: true, fiscalYearLocked: true };
    render(<EditEntityPage />);

    expect(screen.getByRole('combobox', { name: 'Fiscal year starts in' })).toBeDisabled();
    expect(screen.getByTestId('fiscal-year-locked')).toHaveTextContent('already has posted transactions');
    expect(screen.getByText('Locked: this entity already has posted transactions.')).toBeInTheDocument();
  });

  it('locks the fiscal year start when only fiscal periods exist, and leaves the rest of the form editable', () => {
    mocks.entity = { ...nlEntity, hasPostings: false, hasFiscalPeriods: true, baseSettingsLocked: false, fiscalYearLocked: true };
    render(<EditEntityPage />);

    expect(screen.getByRole('combobox', { name: 'Fiscal year starts in' })).toBeDisabled();
    expect(screen.getByTestId('fiscal-year-locked')).toHaveTextContent('fiscal periods have been generated');
    expect(screen.getByRole('combobox', { name: 'Entity type' })).toBeEnabled();
    expect(screen.queryByText('Locked: this entity already has posted transactions.')).not.toBeInTheDocument();
  });
});
