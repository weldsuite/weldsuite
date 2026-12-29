import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { en } from '@weldsuite/i18n/locales/en';

const m = vi.hoisted(() => ({
  rules: { data: [] as unknown[] | undefined, isError: false, refetch: vi.fn() },
  save: vi.fn(),
  saveNow: vi.fn(),
  remove: vi.fn(),
  preview: vi.fn(),
  canManage: true,
  dateFields: [] as unknown[],
}));

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock('@/lib/i18n/provider', async () => {
  const { en: locale } = await import('@weldsuite/i18n/locales/en');
  const { plural } = await import('@weldsuite/i18n/plural');
  type Forms = Parameters<typeof plural>[1];
  return { useI18n: () => ({ t: locale, language: 'en', plural: (count: number, forms: Forms) => plural(count, forms, 'en') }) };
});
vi.mock('@weldsuite/permissions/react', () => ({ usePermissions: () => ({ can: () => m.canManage }) }));
vi.mock('@/hooks/use-debounce', () => ({ useDebounce: (value: unknown) => value }));
vi.mock('@/hooks/queries/use-pipelines-queries', () => ({ usePipelines: () => ({ data: { data: [{ id: 'pip_1', name: 'Sales' }] } }) }));
vi.mock('@/hooks/queries/use-weldcrm-customer-statuses', () => ({
  useCustomerStatusOptions: () => ({ options: [{ value: 'active', label: 'Active', color: 'green' }], isLoading: false }),
}));
vi.mock('./use-date-fields', () => ({ useDateFields: () => ({ fields: m.dateFields, isLoading: false }) }));
vi.mock('@/hooks/queries/use-crm-signals-queries', () => ({
  useCrmSignalRules: () => m.rules,
  useSaveCrmSignalRule: () => ({ mutate: m.saveNow, mutateAsync: m.save, isPending: false }),
  useDeleteCrmSignalRule: () => ({ mutateAsync: m.remove, isPending: false }),
  useCrmSignalRulePreview: (rule: unknown) => {
    m.preview(rule);
    return rule ? { data: { matches: 120, shown: 50 }, isError: false } : { data: undefined, isError: false };
  },
}));

import { InboxRules } from './inbox-rules';

const copy = en.crmInboxRules.settings;
const rule = {
  id: 'crul_1',
  name: 'Quiet customers',
  enabled: true,
  trigger: 'no_contact',
  days: 30,
  record: 'company',
  fieldId: null,
  companyStatus: null,
  pipelineId: null,
  minAmount: null,
  action: 'email',
  subject: null,
  body: null,
};

const pick = async (field: string, option: string) => {
  await userEvent.click(screen.getByRole('combobox', { name: field }));
  await userEvent.click(screen.getByRole('option', { name: option }));
};

// Radix selects need these, and jsdom has neither.
Element.prototype.hasPointerCapture = () => false;
Element.prototype.scrollIntoView = () => undefined;

describe('InboxRules', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    m.rules = { data: [], isError: false, refetch: vi.fn() };
    m.canManage = true;
    m.dateFields = [];
    m.save.mockResolvedValue({});
    m.remove.mockResolvedValue(undefined);
  });

  it('adds a suggested rule, with what it finds shown first', async () => {
    render(<InboxRules />);
    expect(screen.getByText(copy.empty)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: `${copy.triggers.deal_stuck} · 14 days` }));
    const dialog = screen.getByRole('dialog', { name: copy.add });
    expect(within(dialog).getByRole('status')).toHaveTextContent('Finds 120 right now. The Inbox shows 50 at a time.');
    await pick(copy.pipeline, 'Sales');
    await userEvent.type(screen.getByRole('spinbutton', { name: copy.minAmount }), '1000');
    await userEvent.click(screen.getByRole('button', { name: copy.save }));
    expect(m.save).toHaveBeenCalledWith({
      id: undefined,
      rule: expect.objectContaining({
        name: copy.triggers.deal_stuck,
        trigger: 'deal_stuck',
        days: 14,
        pipelineId: 'pip_1',
        minAmount: 1000,
        action: 'task',
      }),
    });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('sends the member to the first mistake instead of saving', async () => {
    render(<InboxRules />);
    await userEvent.click(screen.getByRole('button', { name: copy.add }));
    const days = screen.getByRole('spinbutton', { name: copy.daysLabel.no_contact });
    await userEvent.clear(days);
    expect(days).toHaveAttribute('aria-invalid', 'false');
    await userEvent.click(screen.getByRole('button', { name: copy.save }));
    expect(m.save).not.toHaveBeenCalled();
    expect(days).toHaveFocus();
    expect(days).toHaveAccessibleDescription('Enter a whole number from 1 to 365.');
    expect(m.preview).toHaveBeenLastCalledWith(null);
  });

  it('explains how to get a date field, and offers the ones there are', async () => {
    const { unmount } = render(<InboxRules />);
    const start = () => userEvent.click(screen.getByRole('button', { name: `${copy.triggers.date_near} · 60 days` }));
    await start();
    expect(screen.getByText(copy.noFields)).toBeInTheDocument();
    unmount();
    m.dateFields = [{ id: 'cf_1', name: 'Contract ends', of: 'company' }];
    render(<InboxRules />);
    await start();
    await pick(copy.field, 'Contract ends (Company)');
    expect(screen.getByRole('combobox', { name: copy.status })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: copy.save }));
    expect(m.save.mock.calls[0]![0].rule).toMatchObject({ trigger: 'date_near', fieldId: 'cf_1' });
  });

  it('switches, edits and deletes a rule, but never what it looks for', async () => {
    m.rules.data = [rule];
    render(<InboxRules />);
    await userEvent.click(screen.getByRole('switch', { name: 'Quiet customers' }));
    expect(m.saveNow).toHaveBeenCalledWith({ id: 'crul_1', rule: expect.objectContaining({ enabled: false, days: 30 }) }, expect.anything());

    await userEvent.click(screen.getByRole('button', { name: `${copy.edit}: Quiet customers` }));
    expect(screen.getByRole('combobox', { name: copy.trigger })).toBeDisabled();
    expect(screen.getByRole('combobox', { name: copy.record })).toBeDisabled();
    await userEvent.type(screen.getByRole('textbox', { name: copy.subject }), 'Hello');
    await userEvent.click(screen.getByRole('button', { name: copy.save }));
    expect(m.save).toHaveBeenCalledWith({ id: 'crul_1', rule: expect.objectContaining({ name: 'Quiet customers', subject: 'Hello' }) });

    await userEvent.click(screen.getByRole('button', { name: `${copy.delete}: Quiet customers` }));
    await userEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: copy.delete }));
    expect(m.remove).toHaveBeenCalledWith('crul_1');
  });

  it('is read-only without settings:manage', () => {
    m.canManage = false;
    m.rules.data = [rule];
    render(<InboxRules />);
    expect(screen.getByRole('switch', { name: 'Quiet customers' })).toBeDisabled();
    expect(screen.queryByRole('button')).toBeNull();
  });
});
