import { createContext, useContext, type ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { en } from '@weldsuite/i18n/locales/en';
import type { ConnectorConnection, MoneybirdPushSettings } from '@/hooks/queries/use-connector-queries';

vi.mock('@/lib/i18n/provider', async () => {
  const locale = await import('@weldsuite/i18n/locales/en');
  const { interpolate } = await import('@weldsuite/i18n/provider');
  return { useI18n: () => ({ t: locale.en, language: 'en', format: interpolate }) };
});

interface SelectState {
  value?: string;
  disabled?: boolean;
  onValueChange?: (value: string) => void;
}

// Radix Select needs pointer APIs jsdom lacks: every option is a plain button instead.
const SelectContext = createContext<SelectState>({});
vi.mock('@weldsuite/ui/components/select', () => ({
  Select: ({ children, ...state }: SelectState & { children: ReactNode }) => (
    <SelectContext.Provider value={state}>
      <div data-testid="select" data-value={state.value} data-disabled={state.disabled ? 'true' : 'false'}>
        {children}
      </div>
    </SelectContext.Provider>
  ),
  SelectTrigger: ({ id, children }: { id?: string; children: ReactNode }) => <div id={id}>{children}</div>,
  SelectValue: () => null,
  SelectContent: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  SelectItem: function SelectItem({ value, children }: { value: string; children: ReactNode }) {
    const state = useContext(SelectContext);
    return (
      <button type="button" role="option" aria-selected={state.value === value} onClick={() => state.onValueChange?.(value)}>
        {children}
      </button>
    );
  },
}));

type PushStatusData = {
  pushedInvoices: number;
  failedInvoices: number;
  lastRun: {
    status: string;
    startedAt: string;
    error?: string | null;
    errorSamples?: Array<{ externalId: string; message: string }> | null;
  } | null;
};

const { toast, update, trigger, options } = vi.hoisted(() => ({
  toast: { success: vi.fn(), error: vi.fn() },
  update: { mutate: vi.fn(), isPending: false },
  trigger: { mutate: vi.fn(), isPending: false },
  options: {
    loading: false,
    failed: false,
    data: undefined as unknown,
    status: undefined as unknown,
  },
}));
vi.mock('sonner', () => ({ toast }));
vi.mock('@/hooks/queries/use-connector-queries', () => ({
  useMoneybirdPushOptions: () => ({
    data: options.data === undefined ? undefined : { data: options.data },
    isLoading: options.loading,
    isError: options.failed,
  }),
  useMoneybirdPushStatus: () => ({ data: options.status === undefined ? undefined : { data: options.status } }),
  useUpdateConnector: () => update,
  useTriggerMoneybirdPush: () => trigger,
}));

import { MoneybirdPushSettingsPanel } from './moneybird-push-settings';

const tc = en.settings.integrations.connectors;
const tp = tc.moneybirdPush;

const NO_OVERRIDES = { reverseCharge: null, outsideEu: null, exempt: null, noTax: null };

const SETTINGS: MoneybirdPushSettings = {
  revenueLedgerAccountId: 'la_revenue',
  expenseLedgerAccountId: null,
  taxRateOverrides: NO_OVERRIDES,
};

const LEDGER_ACCOUNTS = [
  { id: 'la_cost', name: 'Bank fees', accountType: 'expense', accountId: '4500' },
  { id: 'la_sales_b', name: 'Services', accountType: 'revenue', accountId: '8010' },
  { id: 'la_sales_a', name: 'Consulting', accountType: 'revenue', accountId: '8000' },
  { id: 'la_other_a', name: 'Equipment', accountType: 'asset', accountId: '0100' },
  { id: 'la_other_b', name: 'Cash', accountType: 'asset', accountId: '1000' },
];

function loadedOptions(): unknown {
  return {
    ledgerAccounts: LEDGER_ACCOUNTS,
    taxRates: [{ id: 'tr_21', name: 'BTW 21%', percentage: 21 }],
  };
}

function idleStatus(overrides: Partial<PushStatusData> = {}): PushStatusData {
  return {
    pushedInvoices: 0,
    failedInvoices: 0,
    lastRun: null,
    ...overrides,
  };
}

function connection(settings: Partial<MoneybirdPushSettings> = {}, overrides: Partial<ConnectorConnection> = {}): ConnectorConnection {
  return {
    id: 'cc_mb',
    provider: 'moneybird',
    enabledSyncs: ['contacts'],
    direction: 'inbound',
    objectSyncDirections: {},
    settings: { moneybirdPush: { ...SETTINGS, ...settings } },
    ...overrides,
  } as ConnectorConnection;
}

/** A connection that sends its contacts to Moneybird. */
function sendingConnection(): ConnectorConnection {
  return connection({}, { objectSyncDirections: { contacts: 'bidirectional' } });
}

function selectById(id: string): HTMLElement {
  return document.getElementById(id)!.closest<HTMLElement>('[data-testid="select"]')!;
}

function choose(select: HTMLElement, optionName: string): void {
  fireEvent.click(within(select).getByRole('option', { name: optionName }));
}

function save(): Record<string, unknown> {
  fireEvent.click(screen.getByRole('button', { name: tp.save }));
  const [input] = update.mutate.mock.calls[0] as [{ settings: { moneybirdPush: Record<string, unknown> } }];
  return input.settings.moneybirdPush;
}

describe('MoneybirdPushSettingsPanel setup', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    options.loading = false;
    options.failed = false;
    options.data = loadedOptions();
    options.status = idleStatus();
    update.isPending = false;
    trigger.isPending = false;
  });

  it('shows a spinner instead of the pickers while the options load', () => {
    options.loading = true;
    options.data = undefined;
    render(<MoneybirdPushSettingsPanel connection={connection()} canManage />);
    expect(screen.queryByText(tp.revenueLedgerLabel)).toBeNull();
    expect(screen.getByText(tp.statusTitle)).toBeTruthy();
  });

  it('says the options could not be loaded', () => {
    options.failed = true;
    options.data = undefined;
    render(<MoneybirdPushSettingsPanel connection={connection()} canManage />);
    expect(screen.getByText(tp.optionsFailed)).toBeTruthy();
    expect(within(selectById('mb-push-revenue-ledger')).queryAllByRole('option')).toHaveLength(0);
  });

  it('puts revenue accounts first in the ledger pickers, each group by name', () => {
    render(<MoneybirdPushSettingsPanel connection={connection()} canManage />);
    for (const id of ['mb-push-revenue-ledger', 'mb-push-expense-ledger']) {
      const names = within(selectById(id)).getAllByRole('option').map((option) => option.textContent);
      expect(names).toEqual(['Consulting', 'Services', 'Bank fees', 'Cash', 'Equipment']);
    }
  });

  it('explains which ledgers the two-way sync uses', () => {
    render(<MoneybirdPushSettingsPanel connection={connection()} canManage />);
    expect(screen.getByText(tp.twoWayLedgerHint)).toBeTruthy();
  });

  it('saves the revenue and expense ledgers', () => {
    render(<MoneybirdPushSettingsPanel connection={connection()} canManage />);
    choose(selectById('mb-push-revenue-ledger'), 'Services');
    choose(selectById('mb-push-expense-ledger'), 'Bank fees');
    expect(save()).toEqual({
      revenueLedgerAccountId: 'la_sales_b',
      expenseLedgerAccountId: 'la_cost',
      taxRateOverrides: NO_OVERRIDES,
    });
  });

  it('sends only the ledgers and tax rate overrides, whatever else the saved settings hold', () => {
    const saved = { enabled: true, sourceConnectionIds: ['cc_1'], startDate: '2026-01-01' };
    render(
      <MoneybirdPushSettingsPanel connection={connection(saved as unknown as Partial<MoneybirdPushSettings>)} canManage />,
    );
    choose(selectById('mb-push-revenue-ledger'), 'Consulting');
    expect(save()).toEqual({
      revenueLedgerAccountId: 'la_sales_a',
      expenseLedgerAccountId: null,
      taxRateOverrides: NO_OVERRIDES,
    });
  });

  it('picks a tax rate for each special case, or goes back to automatic', () => {
    render(<MoneybirdPushSettingsPanel connection={connection()} canManage />);
    const taxSelect = (label: string): HTMLElement =>
      screen.getByText(label).closest<HTMLElement>('div.space-y-1\\.5')!.querySelector<HTMLElement>('[data-testid="select"]')!;

    for (const label of [tp.reverseChargeLabel, tp.outsideEuLabel, tp.exemptLabel, tp.noTaxLabel]) {
      choose(taxSelect(label), 'BTW 21% (21%)');
    }
    choose(taxSelect(tp.exemptLabel), tp.taxAutomatic);
    expect(save()).toMatchObject({
      taxRateOverrides: { reverseCharge: 'tr_21', outsideEu: 'tr_21', exempt: null, noTax: 'tr_21' },
    });
  });

  it('confirms a saved change and reports a failed one', () => {
    render(<MoneybirdPushSettingsPanel connection={connection()} canManage />);
    choose(selectById('mb-push-revenue-ledger'), 'Services');
    save();
    const callbacks = update.mutate.mock.calls[0]![1] as { onSuccess: () => void; onError: () => void };
    act(() => callbacks.onSuccess());
    expect(toast.success).toHaveBeenCalledWith(tp.saved);
    expect((screen.getByRole('button', { name: tp.save }) as HTMLButtonElement).disabled).toBe(true);
    callbacks.onError();
    expect(toast.error).toHaveBeenCalledWith(tp.saveFailed);
  });

  it('keeps Save off until something changes, and while a save runs', () => {
    const { rerender } = render(<MoneybirdPushSettingsPanel connection={connection()} canManage />);
    expect((screen.getByRole('button', { name: tp.save }) as HTMLButtonElement).disabled).toBe(true);
    choose(selectById('mb-push-expense-ledger'), 'Bank fees');
    expect((screen.getByRole('button', { name: tp.save }) as HTMLButtonElement).disabled).toBe(false);

    update.isPending = true;
    rerender(<MoneybirdPushSettingsPanel connection={connection()} canManage />);
    expect((screen.getByRole('button', { name: tp.save }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('starts again from the saved settings when the connection changes', () => {
    const { rerender } = render(<MoneybirdPushSettingsPanel connection={connection()} canManage />);
    choose(selectById('mb-push-revenue-ledger'), 'Services');
    rerender(
      <MoneybirdPushSettingsPanel connection={connection({ revenueLedgerAccountId: 'la_sales_a' }, { id: 'cc_other' })} canManage />,
    );
    expect(selectById('mb-push-revenue-ledger').dataset.value).toBe('la_sales_a');
    expect((screen.getByRole('button', { name: tp.save }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('uses empty settings for a connection that has never saved any', () => {
    render(<MoneybirdPushSettingsPanel connection={{ ...connection(), settings: {} } as ConnectorConnection} canManage />);
    expect(selectById('mb-push-revenue-ledger').dataset.value).toBe('');
    expect(selectById('mb-push-expense-ledger').dataset.value).toBe('');
    choose(selectById('mb-push-revenue-ledger'), 'Services');
    expect(save()).toEqual({
      revenueLedgerAccountId: 'la_sales_b',
      expenseLedgerAccountId: null,
      taxRateOverrides: NO_OVERRIDES,
    });
  });

  it('is read-only for someone who cannot manage the connection', () => {
    render(<MoneybirdPushSettingsPanel connection={sendingConnection()} canManage={false} />);
    expect(screen.queryByRole('button', { name: tp.save })).toBeNull();
    expect(selectById('mb-push-revenue-ledger').dataset.disabled).toBe('true');
    expect(selectById('mb-push-expense-ledger').dataset.disabled).toBe('true');
    expect((screen.getByRole('button', { name: tp.sendNow }) as HTMLButtonElement).disabled).toBe(true);
  });
});

describe('MoneybirdPushSettingsPanel push status', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    options.loading = false;
    options.failed = false;
    options.data = loadedOptions();
    options.status = idleStatus();
    trigger.isPending = false;
  });

  it('shows the count and that nothing has run yet', () => {
    options.status = idleStatus({ pushedInvoices: 4 });
    render(<MoneybirdPushSettingsPanel connection={connection()} canManage />);
    expect(screen.getByText('4 invoices pushed')).toBeTruthy();
    expect(screen.getByText(tp.neverRun)).toBeTruthy();
  });

  it('shows a zero count before the status has loaded', () => {
    options.status = undefined;
    render(<MoneybirdPushSettingsPanel connection={connection()} canManage />);
    expect(screen.getByText('0 invoices pushed')).toBeTruthy();
  });

  it('shows the last run with its status, time and error', () => {
    options.status = idleStatus({
      lastRun: { status: 'error', startedAt: '2026-11-20T10:00:00.000Z', error: 'Moneybird said no' },
    });
    render(<MoneybirdPushSettingsPanel connection={connection()} canManage />);
    expect(screen.getByText(tc.health.error)).toBeTruthy();
    expect(screen.getByText(new Date('2026-11-20T10:00:00.000Z').toLocaleString('en'))).toBeTruthy();
    expect(screen.getByText('Moneybird said no')).toBeTruthy();
  });

  it('shows the last run without a time it cannot read, and keeps an unknown status as it is', () => {
    options.status = idleStatus({ lastRun: { status: 'queued', startedAt: 'not a date' } });
    render(<MoneybirdPushSettingsPanel connection={connection()} canManage />);
    expect(screen.getByText('queued')).toBeTruthy();
    expect(screen.queryByText(tp.neverRun)).toBeNull();
  });

  it('counts failed invoices and lists up to five sample failures', () => {
    options.status = idleStatus({
      failedInvoices: 3,
      lastRun: {
        status: 'partial',
        startedAt: '2026-11-20T10:00:00.000Z',
        errorSamples: [
          { externalId: 'inv_1', message: 'No contact' },
          { externalId: '-', message: 'No tax rate' },
          { externalId: 'inv_3', message: 'Bad total' },
          { externalId: 'inv_4', message: 'Closed period' },
          { externalId: 'inv_5', message: 'Duplicate' },
          { externalId: 'inv_6', message: 'Sixth is hidden' },
        ],
      },
    });
    render(<MoneybirdPushSettingsPanel connection={connection()} canManage />);
    expect(screen.getByText('3 invoices failed')).toBeTruthy();
    expect(screen.getByText(tp.errorSamplesTitle)).toBeTruthy();
    expect(screen.getByText('inv_1: No contact')).toBeTruthy();
    expect(screen.getByText('No tax rate')).toBeTruthy();
    expect(screen.getByText('inv_5: Duplicate')).toBeTruthy();
    expect(screen.queryByText(/Sixth is hidden/)).toBeNull();
  });

  it('sends now when an object sends to Moneybird, and confirms or reports the result', () => {
    render(<MoneybirdPushSettingsPanel connection={sendingConnection()} canManage />);
    fireEvent.click(screen.getByRole('button', { name: tp.sendNow }));
    expect(trigger.mutate).toHaveBeenCalledWith('cc_mb', expect.anything());
    const callbacks = trigger.mutate.mock.calls[0]![1] as { onSuccess: () => void; onError: () => void };
    callbacks.onSuccess();
    expect(toast.success).toHaveBeenCalledWith(tp.pushStarted);
    callbacks.onError();
    expect(toast.error).toHaveBeenCalledWith(tp.pushFailed);
  });

  it('sends now when the connection as a whole sends', () => {
    render(<MoneybirdPushSettingsPanel connection={connection({}, { direction: 'outbound' })} canManage />);
    expect((screen.getByRole('button', { name: tp.sendNow }) as HTMLButtonElement).disabled).toBe(false);
  });

  it('keeps Send now off while every object only imports', () => {
    render(<MoneybirdPushSettingsPanel connection={connection()} canManage />);
    expect((screen.getByRole('button', { name: tp.sendNow }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('keeps Send now off when the object set to send is switched off', () => {
    render(
      <MoneybirdPushSettingsPanel
        connection={connection({}, { enabledSyncs: [], objectSyncDirections: { contacts: 'outbound' } })}
        canManage
      />,
    );
    expect((screen.getByRole('button', { name: tp.sendNow }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('keeps Send now off while a push is running', () => {
    options.status = idleStatus({ lastRun: { status: 'running', startedAt: '2026-11-20T10:00:00.000Z' } });
    render(<MoneybirdPushSettingsPanel connection={sendingConnection()} canManage />);
    expect((screen.getByRole('button', { name: tp.sendNow }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('keeps Send now off while the request to push is being sent', () => {
    trigger.isPending = true;
    render(<MoneybirdPushSettingsPanel connection={sendingConnection()} canManage />);
    expect((screen.getByRole('button', { name: tp.sendNow }) as HTMLButtonElement).disabled).toBe(true);
  });
});
