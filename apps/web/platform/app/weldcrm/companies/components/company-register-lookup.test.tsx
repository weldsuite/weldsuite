import { describe, expect, it, vi, beforeEach } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import type { AutocompleteOption } from '@weldsuite/ui/components/autocomplete';
import type { SuggestInputProps } from '@weldsuite/ui/components/suggest-input';

vi.mock('@weldsuite/i18n/client', () => ({
  useTranslations: () => (key: string, values?: Record<string, unknown>) =>
    values ? `${key} ${JSON.stringify(values)}` : key,
}));

const toastError = vi.fn();
vi.mock('sonner', () => ({ toast: { error: (message: string) => toastError(message) } }));

const lookup = vi.hoisted(() => ({
  available: true,
  searchKvk: vi.fn(),
  kvkDetails: vi.fn(),
  checkVat: vi.fn(),
}));

vi.mock('@/hooks/queries/use-company-lookup-queries', () => ({
  useKvkAvailable: () => lookup.available,
  useCompanyLookup: () => ({
    searchKvk: lookup.searchKvk,
    kvkDetails: lookup.kvkDetails,
    checkVat: lookup.checkVat,
  }),
}));

// The field and its list are the library's; here we hold on to what it is given.
const field = vi.hoisted(() => ({ props: null as SuggestInputProps | null }));
vi.mock('@weldsuite/ui/components/suggest-input', () => ({
  SuggestInput: (props: SuggestInputProps) => {
    field.props = props;
    return <input aria-label="name" placeholder={props.placeholder} onChange={props.onChange} />;
  },
}));

import { CompanyNameInput } from './company-register-lookup';

function props(): SuggestInputProps {
  if (!field.props) throw new Error('not rendered');
  return field.props;
}

const search = (query: string): Promise<AutocompleteOption[]> => props().onSearch(query);

async function pick(option: AutocompleteOption | undefined) {
  if (!option) throw new Error('nothing to pick');
  await act(async () => {
    props().onPick(option);
    await Promise.resolve();
  });
}

const details = {
  source: 'kvk',
  name: 'Test BV Donald',
  tradingName: null,
  registrationNumber: '68750110',
  branchNumber: '000037178598',
  vatNumber: null,
  legalForm: 'Besloten vennootschap',
  industry: 'Teelt van appels en peren',
  sbiActivities: [],
  website: null,
  employeeCount: '1',
  foundationDate: '2017-05-19',
  address: { line1: 'Hizzaarderlaan 3-A', postalCode: '8823SJ', city: 'Lollum', country: 'NL' },
};

describe('CompanyNameInput', () => {
  beforeEach(() => {
    lookup.available = true;
    lookup.searchKvk.mockReset();
    lookup.kvkDetails.mockReset();
    lookup.checkVat.mockReset();
    toastError.mockReset();
  });

  it('searches KvK for a name and fills in the details of the pick', async () => {
    const onFill = vi.fn();
    render(<CompanyNameInput onFill={onFill} />);
    expect(props().placeholder).toBe('crm.quickAddCompany.lookupPlaceholderKvk');

    lookup.searchKvk.mockResolvedValue({
      available: true,
      details: true,
      results: [
        { kvkNumber: '68750110', branchNumber: null, name: 'Test BV Donald', kind: 'rechtspersoon', street: null, city: null },
        { kvkNumber: '69599068', branchNumber: '000038509504', name: 'Bolderbast', kind: 'nevenvestiging', street: 'Oosterwal', city: 'Lochem' },
      ],
    });
    const options = await search('Donald');
    expect(lookup.searchKvk).toHaveBeenCalledWith('Donald');
    expect(options.map((o) => o.label)).toEqual(['Test BV Donald', 'Bolderbast']);
    expect(options[1]?.description).toContain('crm.quickAddCompany.lookupKindBranch');
    expect(options[1]?.description).toContain('Oosterwal, Lochem');

    lookup.kvkDetails.mockResolvedValue(details);
    await pick(options[0]);
    // A legal entity is read from the Basisprofiel: no branch.
    expect(lookup.kvkDetails).toHaveBeenCalledWith('68750110', null);
    // The name goes in at once, the details follow.
    expect(onFill).toHaveBeenNthCalledWith(1, expect.objectContaining({ name: 'Test BV Donald', registrationNumber: '68750110' }));
    expect(onFill).toHaveBeenLastCalledWith(
      expect.objectContaining({ source: 'kvk', name: 'Test BV Donald', legalForm: 'Besloten vennootschap' }),
    );
  });

  it('fills in from the hit alone when the paid details are off', async () => {
    const onFill = vi.fn();
    render(<CompanyNameInput onFill={onFill} />);
    lookup.searchKvk.mockResolvedValue({
      available: true,
      details: false,
      results: [
        { kvkNumber: '69599068', branchNumber: '000038509504', name: 'Bolderbast', kind: 'nevenvestiging', street: 'Oosterwal', city: 'Lochem', country: 'NL' },
        { kvkNumber: '68750110', branchNumber: null, name: 'Test BV Donald', kind: 'rechtspersoon', street: null, city: null, country: null },
      ],
    });
    const options = await search('Bolderbast');
    await pick(options[0]);
    expect(onFill).toHaveBeenLastCalledWith({
      source: 'kvk',
      name: 'Bolderbast',
      registrationNumber: '69599068',
      primaryAddress: { line1: 'Oosterwal', street: 'Oosterwal', city: 'Lochem', country: 'NL' },
    });
    await pick(options[1]);
    expect(onFill).toHaveBeenLastCalledWith({
      source: 'kvk',
      name: 'Test BV Donald',
      registrationNumber: '68750110',
      primaryAddress: undefined,
    });
    expect(lookup.kvkDetails).not.toHaveBeenCalled();
  });

  it('asks the branch profile for a branch office', async () => {
    render(<CompanyNameInput onFill={vi.fn()} />);
    lookup.searchKvk.mockResolvedValue({
      available: true,
      details: true,
      results: [{ kvkNumber: '69599068', branchNumber: '000038509504', name: 'Bolderbast', kind: 'nevenvestiging' }],
    });
    const [option] = await search('Bolderbast');
    lookup.kvkDetails.mockResolvedValue(details);
    await pick(option);
    expect(lookup.kvkDetails).toHaveBeenCalledWith('69599068', '000038509504');
  });

  it('checks a VAT number with VIES and fills in from the answer, with no second call', async () => {
    const onFill = vi.fn();
    render(<CompanyNameInput onFill={onFill} />);
    lookup.checkVat.mockResolvedValue({
      available: true,
      valid: true,
      vatNumber: 'BE0123456789',
      countryCode: 'BE',
      name: 'ACME SA',
      address: { line1: 'Rue de la Loi 16', postalCode: '1000', city: 'Bruxelles', country: 'BE' },
    });
    const [option] = await search('be 0123.456.789');
    expect(lookup.searchKvk).not.toHaveBeenCalled();
    expect(option).toMatchObject({ label: 'ACME SA', disabled: false });
    expect(option?.description).toContain('crm.quickAddCompany.lookupVatValid');

    await pick(option);
    expect(lookup.checkVat).toHaveBeenCalledTimes(1);
    expect(onFill).toHaveBeenCalledWith({
      source: 'vies',
      name: 'ACME SA',
      vatNumber: 'BE0123456789',
      primaryAddress: { line1: 'Rue de la Loi 16', postalCode: '1000', city: 'Bruxelles', country: 'BE' },
    });
  });

  it('cannot pick an invalid VAT number, and says when VIES was down', async () => {
    render(<CompanyNameInput onFill={vi.fn()} />);
    lookup.checkVat.mockResolvedValueOnce({ available: true, valid: false, vatNumber: 'NL000000000B00', countryCode: 'NL' });
    const [invalid] = await search('NL000000000B00');
    expect(invalid).toMatchObject({ disabled: true, description: 'crm.quickAddCompany.lookupVatInvalid' });

    lookup.checkVat.mockResolvedValueOnce({ available: false, valid: false, vatNumber: 'DE123456789', countryCode: 'DE' });
    const [down] = await search('DE123456789');
    expect(down).toMatchObject({ disabled: false, description: 'crm.quickAddCompany.lookupVatUnavailable' });
  });

  it('without KvK only takes VAT numbers', async () => {
    lookup.available = false;
    render(<CompanyNameInput onFill={vi.fn()} />);
    expect(props().placeholder).toBe('crm.quickAddCompany.lookupPlaceholderVat');
    expect(await search('Donald')).toEqual([]);
    expect(lookup.searchKvk).not.toHaveBeenCalled();
  });

  it("says once why there are no suggestions, with the server's message", async () => {
    render(<CompanyNameInput onFill={vi.fn()} />);
    lookup.searchKvk.mockRejectedValue({ isApiError: true, message: 'This workspace has used today’s company lookups.' });
    expect(await search('Don')).toEqual([]);
    expect(await search('Donald')).toEqual([]);
    expect(toastError).toHaveBeenCalledTimes(1);
    expect(toastError).toHaveBeenCalledWith('This workspace has used today’s company lookups.');
  });

  const donald = {
    available: true,
    details: true,
    results: [{ kvkNumber: '68750110', name: 'Test BV Donald', kind: 'rechtspersoon' }],
  };

  it('keeps what the search said when the details fail', async () => {
    const onFill = vi.fn();
    render(<CompanyNameInput onFill={onFill} />);
    lookup.searchKvk.mockResolvedValue(donald);
    lookup.kvkDetails.mockRejectedValue(new Error('network'));
    const [option] = await search('Donald');
    await pick(option);
    expect(toastError).toHaveBeenLastCalledWith('crm.quickAddCompany.lookupFailed');
    expect(onFill).toHaveBeenCalledTimes(1);
    expect(onFill).toHaveBeenCalledWith(expect.objectContaining({ name: 'Test BV Donald', registrationNumber: '68750110' }));
  });

  it('drops details that arrive after the name was changed', async () => {
    const onFill = vi.fn();
    render(<CompanyNameInput onFill={onFill} />);
    lookup.searchKvk.mockResolvedValue(donald);
    let arrive: (value: typeof details) => void = () => undefined;
    lookup.kvkDetails.mockReturnValue(new Promise((resolve) => (arrive = resolve)));
    const [option] = await search('Donald');
    await pick(option);
    fireEvent.change(screen.getByLabelText('name'), { target: { value: 'Acme' } });
    await act(async () => arrive(details));
    expect(onFill).toHaveBeenCalledTimes(1);
  });
});
