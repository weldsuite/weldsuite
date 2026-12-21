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
    buildPayload: (values: Record<string, unknown>) => values,
    reset: vi.fn(),
  }),
}));

import { QuickAddCompanyForm } from './quick-add-company-form';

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
});
