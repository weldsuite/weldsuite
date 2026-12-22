import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { toast } from 'sonner';
import { en } from '@weldsuite/i18n/locales/en';
import { readRulePrefill, writeRulePrefill } from '@/app/weldmail/lib/rule-prefill';
import MailRulesSettingsPage from './page';

const save = vi.fn();
const toggle = vi.fn();
const remove = vi.fn();
let rules: Record<string, unknown>[] = [];

vi.mock('@/hooks/queries/use-mail-queries', () => ({
  useMailAccounts: () => ({
    data: {
      data: [
        { id: 'a1', email: 'one@acme.test', isDefault: true },
        { id: 'a2', email: 'two@acme.test' },
      ],
    },
    isLoading: false,
  }),
  useMailLabels: () => ({ data: { data: [{ name: 'Clients' }] } }),
}));
vi.mock('@/hooks/queries/use-mail-rule-queries', () => ({
  useMailRules: () => ({ data: { data: rules }, isLoading: false }),
  useSaveMailRule: () => ({ mutate: save, isPending: false }),
  useToggleMailRule: () => ({ mutate: toggle, isPending: false }),
  useDeleteMailRule: () => ({ mutate: remove }),
}));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
// Radix Select doesn't open in jsdom: each option is a button instead.
vi.mock('@weldsuite/ui/components/select', async () => {
  const { createContext, useContext } = await import('react');
  const Pick = createContext<(value: string) => void>(() => {});
  type Props = { children?: ReactNode };
  return {
    Select: ({ children, onValueChange }: Props & { onValueChange: (v: string) => void }) => (
      <Pick.Provider value={onValueChange}>{children}</Pick.Provider>
    ),
    SelectTrigger: ({ children, ...props }: Props) => <div {...props}>{children}</div>,
    SelectValue: () => null,
    SelectContent: ({ children }: Props) => <div>{children}</div>,
    SelectItem: ({ children, value }: Props & { value: string }) => {
      const pick = useContext(Pick);
      return (
        <button type="button" onClick={() => pick(value)}>
          {children}
        </button>
      );
    },
  };
});
vi.mock('@/lib/i18n/provider', () => ({ useI18n: () => ({ t: en }) }));

const L = en.mail.settingsRules;

describe('MailRulesSettingsPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    window.sessionStorage.clear();
    rules = [];
  });

  it('says so when a mailbox has no rules', () => {
    render(<MailRulesSettingsPage />);
    expect(screen.getByText(L.empty)).toBeTruthy();
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('lists a rule with what it matches and does', () => {
    rules = [
      {
        id: 'r1',
        name: 'Block them',
        matchType: 'all',
        conditions: [{ field: 'from', operator: 'equals', value: 'x@y.test' }],
        actions: [{ type: 'mark_as_spam' }],
        isActive: true,
      },
    ];
    render(<MailRulesSettingsPage />);
    expect(screen.getByText('Block them')).toBeTruthy();
    expect(
      screen.getByText(
        `${L.fields.from} ${L.operators.equals} x@y.test → ${L.actions.mark_as_spam}`,
      ),
    ).toBeTruthy();
  });

  it('opens the editor filled in for the sender "Filter messages like this" passed, once', () => {
    writeRulePrefill({ accountId: 'a2', from: 'sender@else.test' });
    render(<MailRulesSettingsPage />);

    expect(screen.getByRole('dialog')).toBeTruthy();
    expect(screen.getByDisplayValue('sender@else.test')).toBeTruthy();
    expect(screen.getByDisplayValue('Mail from sender@else.test')).toBeTruthy();
    expect(readRulePrefill()).toBeNull();
  });

  it('asks for the label before saving', () => {
    writeRulePrefill({ accountId: 'a2', from: 'sender@else.test' });
    render(<MailRulesSettingsPage />);

    fireEvent.click(screen.getByRole('button', { name: en.common.actions.save }));
    expect(screen.getByRole('alert').textContent).toBe(L.incomplete);
    expect(save).not.toHaveBeenCalled();
  });

  const press = (name: string) => fireEvent.click(screen.getAllByRole('button', { name })[0]);

  it('builds a rule from the controls and saves it', () => {
    render(<MailRulesSettingsPage />);
    press('two@acme.test');
    press(L.create);
    fireEvent.change(screen.getByLabelText(L.name), { target: { value: 'Files' } });
    press(L.addCondition);
    press(L.matchAny);
    press(L.fields.has_attachment);
    press(L.operators.is_false);
    fireEvent.change(screen.getByLabelText(L.value), { target: { value: 'x' } });
    press(L.addAction);
    press(L.actions.add_label);
    press('Clients');
    fireEvent.click(screen.getAllByRole('button', { name: L.removeAction })[1]);
    fireEvent.click(screen.getByRole('switch', { name: L.stopProcessing }));
    press(en.common.actions.save);

    const [vars, options] = save.mock.calls[0];
    expect(vars.data).toMatchObject({
      accountId: 'a2',
      name: 'Files',
      matchType: 'any',
      conditions: [{ field: 'has_attachment', operator: 'is_false' }, { value: 'x' }],
      actions: [{ type: 'add_label', labelId: 'Clients' }],
      stopProcessing: true,
    });

    act(() => options.onError());
    expect(toast.error).toHaveBeenCalledWith(L.saveFailed);
    act(() => options.onSuccess());
    expect(toast.success).toHaveBeenCalledWith(L.created);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('removes a condition and closes on cancel', () => {
    render(<MailRulesSettingsPage />);
    press(L.create);
    press(L.addCondition);
    fireEvent.click(screen.getAllByRole('button', { name: L.removeCondition })[0]);
    expect(screen.queryByRole('button', { name: L.removeCondition })).toBeNull();
    press(en.common.actions.cancel);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('turns a rule off, edits it and deletes it', () => {
    rules = [
      {
        id: 'r1',
        name: 'Old',
        matchType: 'any',
        conditions: [
          { field: 'from', operator: 'contains', value: 'a' },
          { field: 'to', operator: 'contains', value: 'b' },
        ],
        actions: [{ type: 'archive' }],
        isActive: true,
      },
    ];
    render(<MailRulesSettingsPage />);
    const named = (label: string) => label.replace('{name}', 'Old');

    fireEvent.click(screen.getByRole('switch', { name: named(L.enabled) }));
    expect(toggle.mock.calls[0][0]).toBe('r1');
    act(() => toggle.mock.calls[0][1].onError());
    expect(toast.error).toHaveBeenCalledWith(L.saveFailed);

    press(named(L.edit));
    press(en.common.actions.save);
    expect(save.mock.calls[0][0].id).toBe('r1');
    act(() => save.mock.calls[0][1].onSuccess());
    expect(toast.success).toHaveBeenCalledWith(L.updated);

    press(named(L.delete));
    press(en.common.actions.delete);
    expect(remove.mock.calls[0][0]).toBe('r1');
    act(() => remove.mock.calls[0][1].onSuccess());
    act(() => remove.mock.calls[0][1].onError());
    expect(toast.success).toHaveBeenCalledWith(L.deleted);
    expect(toast.error).toHaveBeenCalledWith(L.deleteFailed);
  });
});
