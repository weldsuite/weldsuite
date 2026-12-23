import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';

const mutateAsync = vi.fn();
// The workspace's statuses in its order: it moved "Lead in" to the top.
const statusOptions = vi.hoisted(() => ({
  current: [
    { value: 'lead_in', label: 'Lead in', color: 'teal' },
    { value: 'prospect', label: 'Prospect', color: 'blue' },
  ],
}));

vi.mock('@/lib/router', () => ({
  Link: ({ href, children, ...rest }: { href: string; children?: React.ReactNode }) => <a href={href} {...rest}>{children}</a>,
}));

vi.mock('@weldsuite/i18n/client', () => ({
  useTranslations: () => (key: string) => key,
}));

vi.mock('@/lib/i18n/provider', async () => {
  const { en } = await import('@weldsuite/i18n/locales/en');
  return { useI18n: () => ({ t: en, language: 'en' }) };
});

// The form shows who will own the new record: the signed-in person.
vi.mock('@/lib/auth', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/auth')>()),
  useAuth: () => ({ userId: 'user_me' }),
}));

vi.mock('@/hooks/queries/use-companies-queries', () => ({
  useCreateCompany: () => ({ mutateAsync, isPending: false }),
}));

vi.mock('@/hooks/queries/use-weldcrm-customer-statuses', () => ({
  useCustomerStatusOptions: () => ({ options: statusOptions.current, isLoading: false }),
}));

vi.mock('@/app/settings/object-templates/use-template-picker', () => ({
  useTemplatePicker: () => ({
    templates: [],
    templateId: '',
    setTemplateId: vi.fn(),
    visibleSlugs: ['name'],
    requiredSlugs: [],
    customFieldBySlug: {},
    // As the real one: only shown fields, and no empty values.
    buildPayload: (values: Record<string, unknown>) =>
      Object.fromEntries(Object.entries(values).filter(([, v]) => v !== '' && v !== undefined)),
    reset: vi.fn(),
  }),
}));

// The register search itself is a popover over the network; here it is a
// button that hands the form what a KvK pick returns.
const kvkFill = vi.hoisted(() => ({
  source: 'kvk' as const,
  name: 'Test BV Donald',
  registrationNumber: '68750110',
  industry: 'Teelt van appels en peren',
  employeeCount: '1',
  foundationDate: '2017-05-19',
  legalForm: 'Besloten vennootschap',
  primaryAddress: { line1: 'Hizzaarderlaan 3-A', postalCode: '8823SJ', city: 'Lollum', country: 'NL' },
}));

vi.mock('./company-register-lookup', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./company-register-lookup')>()),
  CompanyRegisterLookup: ({ onFill }: { onFill: (fill: typeof kvkFill) => void }) => (
    <button type="button" onClick={() => onFill(kvkFill)}>
      pick from register
    </button>
  ),
}));

import { QuickAddCompanyForm, withRegisterFill } from './quick-add-company-form';
import { fillFromKvk, fillFromVat } from './company-register-lookup';

describe('QuickAddCompanyForm', () => {
  it('rejects a name of only spaces as missing', async () => {
    render(<QuickAddCompanyForm onCancel={vi.fn()} />);
    fireEvent.change(screen.getByRole('textbox', { name: /name/i }), { target: { value: '   ' } });

    fireEvent.click(screen.getByRole('button', { name: 'crm.quickAddCompany.saveButton' }));

    expect(await screen.findByText('crm.quickAddCompany.nameRequired')).toBeInTheDocument();
    expect(mutateAsync).not.toHaveBeenCalled();
  });

  it('saves the name without the spaces around it', async () => {
    mutateAsync.mockResolvedValue({ data: { id: 'cmp_1', displayName: 'Acme' } });

    render(<QuickAddCompanyForm initialName="  Acme  " onCancel={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: 'crm.quickAddCompany.saveButton' }));

    await waitFor(() => expect(mutateAsync).toHaveBeenCalled());
    expect(mutateAsync).toHaveBeenCalledWith(expect.objectContaining({ name: 'Acme' }));
  });

  it("saves the company as owned by whoever adds it, with the workspace's first status", async () => {
    mutateAsync.mockClear();
    mutateAsync.mockResolvedValue({ data: { id: 'cmp_2', displayName: 'Globex' } });

    render(<QuickAddCompanyForm initialName="Globex" onCancel={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: 'crm.quickAddCompany.saveButton' }));

    await waitFor(() => expect(mutateAsync).toHaveBeenCalled());
    expect(mutateAsync).toHaveBeenCalledWith(expect.objectContaining({ ownerId: 'user_me', status: 'lead_in' }));
  });

  it('fills the form from a register pick and saves what it cannot show', async () => {
    mutateAsync.mockClear();
    mutateAsync.mockResolvedValue({ data: { id: 'cmp_3', displayName: 'Test BV Donald' } });

    render(<QuickAddCompanyForm initialName="donald" onCancel={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: 'pick from register' }));

    expect(screen.getByRole('textbox', { name: /name/i })).toHaveValue('Test BV Donald');
    expect(screen.getByRole('status')).toHaveTextContent('Besloten vennootschap');
    fireEvent.click(screen.getByRole('button', { name: 'crm.quickAddCompany.saveButton' }));

    await waitFor(() => expect(mutateAsync).toHaveBeenCalled());
    expect(mutateAsync).toHaveBeenCalledWith(
      expect.objectContaining({
        name: 'Test BV Donald',
        registrationNumber: '68750110',
        industry: 'Teelt van appels en peren',
        foundationDate: '2017-05-19',
        primaryAddress: kvkFill.primaryAddress,
      }),
    );
    // Companies have no legal form field: it is shown, not sent.
    expect(mutateAsync.mock.calls[0]?.[0]).not.toHaveProperty('legalForm');
  });
});

describe('withRegisterFill', () => {
  it('keeps what the user left in a shown field', () => {
    const payload = withRegisterFill(
      { name: 'Mine' },
      { source: 'vies', name: 'THEIRS', vatNumber: 'BE0123456789', primaryAddress: { city: 'Bruxelles' } },
      ['name', 'vatNumber'],
    );
    // vatNumber is shown and was emptied by the user, so it stays out.
    expect(payload).toEqual({ name: 'Mine', primaryAddress: { city: 'Bruxelles' } });
  });
});

describe('register fills', () => {
  it('drops empty values', () => {
    const fill = fillFromKvk({
      source: 'kvk',
      name: 'Test BV Donald',
      tradingName: null,
      registrationNumber: '68750110',
      branchNumber: null,
      vatNumber: null,
      legalForm: ' ',
      industry: null,
      sbiActivities: [],
      website: 'www.example.nl',
      employeeCount: null,
      foundationDate: null,
      address: { line1: 'Kerkstraat 1', city: 'Lochem', postalCode: null },
    });
    expect(fill).toMatchObject({ name: 'Test BV Donald', website: 'www.example.nl', primaryAddress: { line1: 'Kerkstraat 1', city: 'Lochem' } });
    expect(fill.legalForm).toBeUndefined();
    expect(fill.primaryAddress).not.toHaveProperty('postalCode');
  });

  it('takes the VAT number VIES normalized', () => {
    expect(
      fillFromVat({ available: true, valid: true, vatNumber: 'BE0123456789', countryCode: 'BE', name: null, address: null }),
    ).toEqual({ source: 'vies', name: undefined, vatNumber: 'BE0123456789', primaryAddress: undefined });
  });
});

