import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { VatReturn } from '@/lib/api/domains/weldbooks';

const api = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), patch: vi.fn(), put: vi.fn(), delete: vi.fn() }));
vi.mock('@/lib/api/weldbooks-client', () => ({ weldbooksApi: api, setWeldbooksEntityId: vi.fn() }));
vi.mock('@/components/object-panel', () => import('@/components/objects/_shared/object-panel-test-mock'));
const permissions = vi.hoisted(() => ({ allowed: new Set<string>() }));
vi.mock('@weldsuite/permissions/react', () => ({
  usePermissions: () => ({ can: (permission: string) => permissions.allowed.has(permission) }),
}));
const jurisdiction = vi.hoisted(() => ({ vatReturn: true, vatReport: false, code: 'NL' }));
vi.mock('@/lib/weldbooks/use-jurisdiction', () => ({
  useCurrentJurisdiction: () => ({
    code: jurisdiction.code,
    features: { vatReturn: jurisdiction.vatReturn, vatReport: jurisdiction.vatReport },
    isResolved: true,
    isError: false,
  }),
}));
// Stable, like the real formatter's callbacks: the mark-as-filed dialog resets its form when this changes.
const today = vi.hoisted(() => () => '2026-04-10');
vi.mock('@tanstack/react-router', async (importOriginal) => {
  const { RouteLink } = await import('@/app/weldbooks/invoices/components/test-utils');
  return { ...(await importOriginal<typeof import('@tanstack/react-router')>()), Link: RouteLink };
});
vi.mock('@/lib/weldbooks/use-weldbooks-format', () => ({
  useWeldbooksFormat: () => ({
    formatMoney: (value: number | string | null | undefined) => `€${Number(value ?? 0).toFixed(2)}`,
    formatDate: (value: string | null | undefined) => (value ? `date:${value}` : ''),
    formatDateTime: (value: string) => `datetime:${value.slice(0, 10)}`,
    today,
  }),
}));
const edition = vi.hoisted(() => ({ digipoort: true, questions: true }));
vi.mock('@/lib/edition', () => ({
  isFeatureAvailable: (feature: string) => {
    if (feature === 'books-questions') return edition.questions;
    return feature === 'vat-digipoort' ? edition.digipoort : true;
  },
}));
vi.mock('@/components/accounting/questions/record-question-chat', () => ({
  RecordQuestionChat: ({ recordType, recordId }: { recordType: string; recordId: string }) => (
    <div data-testid="record-question-chat" data-type={recordType} data-id={recordId} />
  ),
}));

const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn(), info: vi.fn() }));
vi.mock('sonner', () => ({ toast }));
vi.mock('@/hooks/use-workspace-url', () => ({ useWorkspaceUrl: () => (path: string) => `https://app.test${path}` }));
vi.mock('@/components/entity-audit-panel', () => ({
  EntityAuditPanel: ({ entityType, entityId }: { entityType: string; entityId: string }) => (
    <div data-testid="audit-panel">{`${entityType}:${entityId}`}</div>
  ),
}));

import { VatReturnPanel } from './vat-return-panel';
import { panelOpen } from '@/components/objects/_shared/object-panel-test-mock';
import { installPointerPolyfills, renderWithProviders } from '@/app/weldbooks/sales-tax/setup/test-support';

function vatReturn(extra: Partial<VatReturn> = {}): VatReturn {
  return {
    id: 'vr_1',
    periodType: 'quarterly',
    periodStart: '2026-01-01',
    periodEnd: '2026-03-31',
    periodLabel: 'Q1 2026',
    status: 'calculated',
    rubrieken: { r1a: 10000, r1aBtw: 2100, r5a: 2100, r5b: 600, r5g: 1500 },
    suppletieDeadline: null,
    filingReference: null,
    filedAt: null,
    filedBy: null,
    notes: null,
    ...extra,
  };
}

function serve(vr: VatReturn | null) {
  api.get.mockImplementation(async (path: string) => {
    if (path === '/vat-returns/vr_1') {
      if (vr === null) return { data: null };
      return { data: vr };
    }
    if (path === '/vat-returns/vr_1/xml') return '<xml/>';
    return { data: [] };
  });
}

function renderPanel(onClose = vi.fn()) {
  renderWithProviders(<VatReturnPanel id="vr_1" isOpen onClose={onClose} mode="fullscreen" onModeChange={vi.fn()} />);
  return onClose;
}

beforeAll(installPointerPolyfills);

beforeEach(() => {
  api.get.mockReset();
  api.post.mockReset().mockResolvedValue({ data: {} });
  api.delete.mockReset().mockResolvedValue(undefined);
  panelOpen.mockReset();
  toast.success.mockReset();
  toast.error.mockReset();
  toast.info.mockReset();
  jurisdiction.vatReturn = true;
  jurisdiction.vatReport = false;
  jurisdiction.code = 'NL';
  edition.digipoort = true;
  edition.questions = true;
  permissions.allowed = new Set(['reports:read', 'reports:create', 'reports:update', 'reports:delete']);
  serve(vatReturn());
});

describe('VatReturnPanel', () => {
  it('shows the period and status in the header and the headline totals in the Details tab', async () => {
    renderPanel();
    expect(await screen.findByText('VAT return Q1 2026')).toBeInTheDocument();
    expect(screen.getAllByText('Calculated').length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText('VAT due (5a)').parentElement?.nextElementSibling).toHaveTextContent('€2100.00');
    expect(screen.getByText('Input VAT (5b)').parentElement?.nextElementSibling).toHaveTextContent('€600.00');
    expect(screen.getByText('Total (5g)').parentElement?.nextElementSibling).toHaveTextContent('€1500.00');
    expect(screen.getByText('date:2026-01-01 — date:2026-03-31')).toBeInTheDocument();
    expect(screen.getByText('Quarterly')).toBeInTheDocument();
  });

  it('shows the filing details, the correction deadline and the notes of a filed return', async () => {
    serve(
      vatReturn({
        status: 'filed',
        filingReference: 'KEN-123',
        filedAt: '2026-04-02T10:00:00.000Z',
        filedBy: 'Jan',
        suppletieDeadline: '2026-06-30',
        notes: 'Filed on the last day',
      }),
    );
    renderPanel();
    expect(await screen.findByText('KEN-123')).toBeInTheDocument();
    expect(screen.getByText('datetime:2026-04-02')).toBeInTheDocument();
    expect(screen.getByText('Jan')).toBeInTheDocument();
    expect(screen.getByText('date:2026-06-30')).toBeInTheDocument();
    expect(screen.getByText('Filed on the last day')).toBeInTheDocument();
  });

  it('lists the boxes of the aangifte with their turnover, VAT and the totals', async () => {
    const user = userEvent.setup();
    renderPanel();
    await user.click(await screen.findByRole('tab', { name: 'Return boxes' }));

    const boxRow = screen.getByText('1a. Supplies and services taxed at the standard rate').parentElement as HTMLElement;
    expect(boxRow).toHaveTextContent('€10000.00€2100.00');
    const total = screen.getByText('5g. Total to pay / to reclaim').parentElement as HTMLElement;
    expect(total).toHaveTextContent('€1500.00');
  });

  it('shows the audit log of the VAT return in the History tab', async () => {
    const user = userEvent.setup();
    renderPanel();
    await user.click(await screen.findByRole('tab', { name: 'Audit Log' }));
    expect(screen.getByTestId('audit-panel')).toHaveTextContent('vat_return:vr_1');
  });

  it('files a calculated return and says so', async () => {
    const user = userEvent.setup();
    renderPanel();
    await user.click(await screen.findByRole('button', { name: 'File with the Dutch Tax Administration' }));
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/vat-returns/vr_1/file'));
    expect(await screen.findByText('VAT return filed')).toBeInTheDocument();
  });

  it('shows why filing failed', async () => {
    api.post.mockRejectedValue(new Error('Digipoort is down'));
    const user = userEvent.setup();
    renderPanel();
    await user.click(await screen.findByRole('button', { name: 'File with the Dutch Tax Administration' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Filing failed: Digipoort is down');
  });

  it('offers no filing for a return that is already filed, but offers the follow-up', async () => {
    const user = userEvent.setup();
    serve(vatReturn({ status: 'filed' }));
    renderPanel();
    await screen.findByText('VAT return Q1 2026');
    expect(screen.queryByRole('button', { name: 'File with the Dutch Tax Administration' })).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'More actions' }));
    expect(await screen.findByRole('menuitem', { name: 'Check status' })).toBeInTheDocument();
    expect(screen.getByRole('menuitem', { name: 'Check for corrections' })).toBeInTheDocument();
    expect(screen.queryByRole('menuitem', { name: 'Delete' })).not.toBeInTheDocument();
  });

  it('opens the correction on top when the ledger changed after filing', async () => {
    const user = userEvent.setup();
    serve(vatReturn({ status: 'filed' }));
    api.post.mockResolvedValue({ data: { correctionRequired: true, id: 'vr_2', netDiff: 50, message: 'A correction is needed' } });
    renderPanel();
    await user.click(await screen.findByRole('button', { name: 'More actions' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Check for corrections' }));

    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/vat-returns/vr_1/suppletie'));
    await waitFor(() => expect(toast.info).toHaveBeenCalledWith('A correction is needed'));
    expect(panelOpen).toHaveBeenCalledWith({ type: 'vat_return', id: 'vr_2', mode: 'fullscreen', stack: true });
  });

  it('shows the filing status of a filed return', async () => {
    const user = userEvent.setup();
    api.get.mockImplementation(async (path: string) => {
      if (path === '/vat-returns/vr_1') return { data: vatReturn({ status: 'filed' }) };
      if (path === '/vat-returns/vr_1/filing-status') return { data: { id: 'vr_1', kenmerk: 'K', status: 'accepted' } };
      return { data: [] };
    });
    renderPanel();
    await user.click(await screen.findByRole('button', { name: 'More actions' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Check status' }));
    await waitFor(() => expect(toast.info).toHaveBeenCalledWith('Filing status: accepted'));
  });

  it('deletes a return that was not filed, after a confirmation, and closes the panel', async () => {
    const user = userEvent.setup();
    const onClose = renderPanel();
    await user.click(await screen.findByRole('button', { name: 'More actions' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Delete' }));
    const dialog = await screen.findByRole('dialog');
    expect(api.delete).not.toHaveBeenCalled();
    await user.click(within(dialog).getByRole('button', { name: 'Delete' }));

    await waitFor(() => expect(api.delete).toHaveBeenCalledWith('/vat-returns/vr_1'));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(toast.success).toHaveBeenCalledWith('VAT return deleted');
  });

  it('keeps the panel open and says why when the delete fails', async () => {
    api.delete.mockRejectedValue(new Error('Already filed'));
    const user = userEvent.setup();
    const onClose = renderPanel();
    await user.click(await screen.findByRole('button', { name: 'More actions' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Delete' }));
    await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Delete' }));

    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('Could not delete the VAT return', { description: 'Already filed' }));
    expect(onClose).not.toHaveBeenCalled();
  });

  it('offers only what the permissions allow', async () => {
    const user = userEvent.setup();
    permissions.allowed = new Set(['reports:read']);
    renderPanel();
    await screen.findByText('VAT return Q1 2026');
    expect(screen.queryByRole('button', { name: 'File with the Dutch Tax Administration' })).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'More actions' }));
    expect(await screen.findByRole('menuitem', { name: 'Download XML' })).toBeInTheDocument();
    expect(screen.queryByRole('menuitem', { name: 'Delete' })).not.toBeInTheDocument();
  });

  it('shows a payable total as a plain amount and only a refund in green', async () => {
    serve(vatReturn({ rubrieken: { r5a: 100, r5b: 0, r5g: 100 } }));
    const { unmount } = renderWithProviders(
      <VatReturnPanel id="vr_1" isOpen onClose={vi.fn()} mode="fullscreen" onModeChange={vi.fn()} />,
    );
    const payable = (await screen.findByText('Total (5g)')).parentElement?.nextElementSibling?.firstElementChild;
    expect(payable).not.toHaveClass('text-red-600');
    expect(payable).not.toHaveClass('text-green-600');
    unmount();

    serve(vatReturn({ rubrieken: { r5a: 0, r5b: 40, r5g: -40 } }));
    renderPanel();
    const refund = (await screen.findByText('Total (5g)')).parentElement?.nextElementSibling?.firstElementChild;
    expect(refund).toHaveClass('text-green-600');
  });

  it('keeps Mark as filed in the menu where Digipoort files the return', async () => {
    const user = userEvent.setup();
    renderPanel();
    await screen.findByText('VAT return Q1 2026');
    expect(screen.queryByRole('button', { name: 'Mark as filed' })).not.toBeInTheDocument();

    // For a return filed in Mijn Belastingdienst Zakelijk, such as one of a year Digipoort no longer takes.
    await user.click(screen.getByRole('button', { name: 'More actions' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Mark as filed' }));
    expect(within(await screen.findByRole('dialog')).getByLabelText('Filed on')).toBeInTheDocument();
  });

  it('marks a return as filed by hand where there is no Digipoort, with a reference and a date', async () => {
    edition.digipoort = false;
    const user = userEvent.setup();
    renderPanel();
    expect(screen.queryByRole('button', { name: 'File with the Dutch Tax Administration' })).not.toBeInTheDocument();
    await user.click(await screen.findByRole('button', { name: 'Mark as filed' }));

    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByLabelText('Filed on')).toHaveValue('2026-04-10');
    await user.type(within(dialog).getByLabelText('Filing reference (optional)'), 'EU-2026-77');
    await user.click(within(dialog).getByRole('button', { name: 'Mark as filed' }));

    await waitFor(() =>
      expect(api.post).toHaveBeenCalledWith('/vat-returns/vr_1/mark-filed', {
        filingReference: 'EU-2026-77',
        filedAt: '2026-04-10',
      }),
    );
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Return marked as filed'));
  });

  it('needs reports:update to mark a return as filed', async () => {
    edition.digipoort = false;
    permissions.allowed = new Set(['reports:read']);
    renderPanel();
    await screen.findByText('VAT return Q1 2026');
    expect(screen.queryByRole('button', { name: 'Mark as filed' })).not.toBeInTheDocument();
  });

  it('shows the filing details and the correction follow-up of a return filed by hand', async () => {
    edition.digipoort = false;
    const user = userEvent.setup();
    serve(vatReturn({ status: 'filed', filingReference: 'EU-77', filedAt: '2026-04-02', filedBy: 'Jan' }));
    renderPanel();
    expect(await screen.findByText('Filing reference')).toBeInTheDocument();
    expect(screen.getByText('EU-77')).toBeInTheDocument();
    expect(screen.getByText('date:2026-04-02')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Mark as filed' })).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'More actions' }));
    expect(await screen.findByRole('menuitem', { name: 'Check for corrections' })).toBeInTheDocument();
    expect(screen.queryByRole('menuitem', { name: 'Check status' })).not.toBeInTheDocument();
  });

  it('recalculates an open return from the current bookings', async () => {
    const user = userEvent.setup();
    serve(vatReturn({ periodStart: '2026-01-01T00:00:00.000Z', periodEnd: '2026-03-31T00:00:00.000Z' }));
    renderPanel();
    expect(await screen.findByText(/only included once you recalculate/)).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'More actions' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Recalculate' }));

    await waitFor(() =>
      expect(api.post).toHaveBeenCalledWith('/vat-returns/calculate', {
        periodType: 'quarterly',
        periodStart: '2026-01-01',
        periodEnd: '2026-03-31',
        periodLabel: 'Q1 2026',
      }),
    );
    expect(toast.success).toHaveBeenCalledWith('VAT return recalculated from the current bookings');
  });

  it('offers no recalculation of a filed return or a correction', async () => {
    const user = userEvent.setup();
    serve(vatReturn({ status: 'filed' }));
    renderPanel();
    await user.click(await screen.findByRole('button', { name: 'More actions' }));
    expect(await screen.findByRole('menuitem', { name: 'Download XML' })).toBeInTheDocument();
    expect(screen.queryByRole('menuitem', { name: 'Recalculate' })).not.toBeInTheDocument();
  });

  it('treats a submitted return as sent: no filing, but the status can be checked', async () => {
    const user = userEvent.setup();
    serve(vatReturn({ status: 'submitted', filingReference: 'K-9' }));
    renderPanel();
    expect(await screen.findByText('Sent, waiting for the Belastingdienst')).toBeInTheDocument();
    expect(screen.getAllByText('Submitted').length).toBeGreaterThanOrEqual(1);
    expect(screen.queryByRole('button', { name: 'File with the Dutch Tax Administration' })).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'More actions' }));
    expect(await screen.findByRole('menuitem', { name: 'Check status' })).toBeInTheDocument();
    expect(screen.queryByRole('menuitem', { name: 'Delete' })).not.toBeInTheDocument();
    expect(screen.queryByRole('menuitem', { name: 'Recalculate' })).not.toBeInTheDocument();
  });

  it('shows the reason a return was rejected and lets it be filed again', async () => {
    serve(vatReturn({ status: 'rejected', rejectionReason: 'Rubriek 1a does not add up', rejectedAt: '2026-04-05T09:00:00.000Z' }));
    renderPanel();
    expect(await screen.findByTestId('rejection-notice')).toHaveTextContent('Rubriek 1a does not add up');
    expect(screen.getByText('date:2026-04-05T09:00:00.000Z')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'File with the Dutch Tax Administration' })).toBeInTheDocument();
  });

  it('badges a return that was filed in the test environment', async () => {
    serve(vatReturn({ status: 'submitted', digipoortResponse: { environment: 'preprod' } }));
    renderPanel();
    expect(await screen.findByTestId('preprod-badge')).toHaveTextContent('Test environment (pre-production)');
  });

  it('says the return was sent, not filed, when Digipoort accepted the delivery', async () => {
    const user = userEvent.setup();
    api.post.mockResolvedValue({ data: { id: 'vr_1', status: 'submitted', kenmerk: 'K', digipoortSuccess: true, simulated: false, message: 'ok' } });
    renderPanel();
    await user.click(await screen.findByRole('button', { name: 'File with the Dutch Tax Administration' }));
    expect(await screen.findByText('VAT return sent through Digipoort')).toBeInTheDocument();
  });

  it('lists the messages Digipoort reported after a status check', async () => {
    const user = userEvent.setup();
    api.get.mockImplementation(async (path: string) => {
      if (path === '/vat-returns/vr_1') return { data: vatReturn({ status: 'submitted' }) };
      if (path === '/vat-returns/vr_1/filing-status')
        return {
          data: {
            id: 'vr_1',
            kenmerk: 'K',
            success: true,
            simulated: false,
            status: 'rejected',
            reason: 'Invalid BSN',
            statuses: [{ code: '300', at: '2026-04-02T10:00:00Z', description: 'Rejected', errorCode: 'E42', errorDescription: 'Invalid BSN' }],
          },
        };
      return { data: [] };
    });
    renderPanel();
    await user.click(await screen.findByRole('button', { name: 'More actions' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Check status' }));
    const summary = await screen.findByTestId('filing-status');
    expect(within(summary).getByText('Error E42: Invalid BSN')).toBeInTheDocument();
    expect(within(summary).getAllByText('Rejected')).toHaveLength(2);
    // The return is read again so its new status shows.
    await waitFor(() => expect(api.get.mock.calls.filter(([path]) => path === '/vat-returns/vr_1').length).toBeGreaterThan(1));
  });

  it('says why a status lookup failed', async () => {
    const user = userEvent.setup();
    api.get.mockImplementation(async (path: string) => {
      if (path === '/vat-returns/vr_1') return { data: vatReturn({ status: 'submitted' }) };
      if (path === '/vat-returns/vr_1/filing-status') return { data: { id: 'vr_1', success: false, status: 'unknown', error: 'No connection' } };
      return { data: [] };
    });
    renderPanel();
    await user.click(await screen.findByRole('button', { name: 'More actions' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Check status' }));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('No connection'));
  });

  it('shows the message when Digipoort refuses a filing, or when a correction cannot be sent', async () => {
    api.post.mockRejectedValue(new Error('The BTW-aangifte was not filed: certificate expired'));
    const user = userEvent.setup();
    renderPanel();
    await user.click(await screen.findByRole('button', { name: 'File with the Dutch Tax Administration' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('The BTW-aangifte was not filed: certificate expired');
  });

  it('says so when the jurisdiction has no VAT return', async () => {
    jurisdiction.vatReturn = false;
    renderPanel();
    expect(await screen.findByText('No VAT return for this entity')).toBeInTheDocument();
  });

  it('says so when the return does not exist', async () => {
    serve(null);
    renderPanel();
    expect(await screen.findByText('VAT return not found.')).toBeInTheDocument();
  });
});

describe('VatReturnPanel: questions to the accountant (books-questions)', () => {
  beforeAll(installPointerPolyfills);

  it("has a Chat tab with the return's chat", async () => {
    const user = userEvent.setup();
    serve(vatReturn());
    renderPanel();
    await user.click(await screen.findByRole('tab', { name: 'Chat' }));
    const chat = screen.getByTestId('record-question-chat');
    expect(chat).toHaveAttribute('data-type', 'vat_return');
    expect(chat).toHaveAttribute('data-id', 'vr_1');
  });

  it('has no Chat tab on Global', async () => {
    edition.questions = false;
    serve(vatReturn());
    renderPanel();
    await screen.findByRole('tab', { name: 'Details' });
    expect(screen.queryByRole('tab', { name: 'Chat' })).not.toBeInTheDocument();
  });

  it('shows the check above the filing actions of the Details tab, and fetches it for this return', async () => {
    permissions.allowed = new Set(['reports:read', 'reports:update']);
    serve(vatReturn());
    api.get.mockImplementation(async (path: string) => {
      if (path === '/vat-returns/vr_1') return { data: vatReturn() };
      if (path === '/vat-returns/vr_1/checks') {
        return {
          data: {
            unprocessed_bank_lines: { count: 3, sampleIds: ['b1'] },
            unbooked_documents: { count: 0, sampleIds: [] },
            missing_receipts: { count: 0, sampleIds: [], restricted: true },
            possible_duplicates: { count: 0, sampleIds: [] },
            draft_invoices_in_period: { count: 0, sampleIds: [] },
            open_transfers: { count: 0, sampleIds: [] },
          },
        };
      }
      return { data: [] };
    });
    renderPanel();
    const check = await screen.findByTestId('vat-check');
    expect(await within(check).findByTestId('vat-check-unprocessed_bank_lines-count')).toHaveTextContent('3');
    expect(within(check).getByTestId('vat-check-missing_receipts-restricted')).toBeInTheDocument();
    expect(api.get).toHaveBeenCalledWith('/vat-returns/vr_1/checks');
    // A warning only: the file action is still there.
    expect(screen.getByRole('button', { name: /File with/ })).toBeEnabled();
  });

  it('shows no check, and asks for none, on Global', async () => {
    edition.questions = false;
    permissions.allowed = new Set(['reports:read']);
    serve(vatReturn());
    renderPanel();
    await screen.findByRole('tab', { name: 'Details' });
    expect(screen.queryByTestId('vat-check')).not.toBeInTheDocument();
    expect(api.get).not.toHaveBeenCalledWith('/vat-returns/vr_1/checks');
  });
});

describe('a Belgian return, copied by hand', () => {
  const belgian = (extra: Partial<VatReturn> = {}) =>
    vatReturn({
      rubrieken: { b03: 1000, b54: 210, b61: 0, b82: 200, b59: 42, b71: 168, m61: 0, m62: 0, r5a: 210, r5b: 42, r5g: 168 },
      ...extra,
    });

  beforeEach(() => {
    jurisdiction.vatReturn = false;
    jurisdiction.vatReport = true;
    jurisdiction.code = 'BE';
    api.patch.mockReset().mockResolvedValue({ data: {} });
    serve(belgian());
  });

  it('points to Intervat and offers only what applies to it', async () => {
    const user = userEvent.setup();
    renderPanel();
    expect(await screen.findByRole('link', { name: /Open Intervat/ })).toHaveAttribute(
      'href',
      'https://finance.belgium.be/en/E-services/Intervat',
    );
    expect(screen.getByText('VAT due')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Mark as filed' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^File/ })).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'More actions' }));
    expect(await screen.findByRole('menuitem', { name: 'Recalculate' })).toBeInTheDocument();
    expect(screen.queryByRole('menuitem', { name: 'Download XML' })).not.toBeInTheDocument();
  });

  it('copies a box, copies them all, and shows the empty ones on request', async () => {
    const user = userEvent.setup();
    const write = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue();
    renderPanel();
    await user.click(await screen.findByRole('tab', { name: 'Return boxes' }));
    await user.click(await screen.findByRole('button', { name: 'Copy the amount of box 03' }));
    expect(write).toHaveBeenLastCalledWith('1000,00');
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Copied box 03'));
    await user.click(screen.getByRole('button', { name: 'Copy all boxes' }));
    expect(write).toHaveBeenLastCalledWith('03\t1000,00\n82\t200,00\n54\t210,00\n59\t42,00\n71\t168,00');
    expect(screen.queryByText('Sales at 6%')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Show empty boxes' }));
    expect(screen.getByText('Sales at 6%')).toBeInTheDocument();
  });

  it('saves a correction of an earlier return', async () => {
    const user = userEvent.setup();
    renderPanel();
    await user.click(await screen.findByRole('tab', { name: 'Return boxes' }));
    const owed = await screen.findByLabelText('VAT you still owe (counts in box 61)');
    await user.type(owed, 'ten');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Enter an amount of 0 or more');
    expect(api.patch).not.toHaveBeenCalled();
    await user.clear(owed);
    await user.type(owed, '12,50');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() =>
      expect(api.patch).toHaveBeenCalledWith('/vat-returns/vr_1', { rubrieken: { m61: 12.5, m62: 0 } }),
    );
  });

  it('is only read once it is filed', async () => {
    serve(belgian({ status: 'filed' }));
    const user = userEvent.setup();
    renderPanel();
    await user.click(await screen.findByRole('tab', { name: 'Return boxes' }));
    expect(await screen.findByText('Sales at 21%')).toBeInTheDocument();
    expect(screen.queryByText('Corrections of earlier returns')).not.toBeInTheDocument();
  });
});

describe('a German return, copied by hand', () => {
  it('copies whole euros without VAT and asks for the import VAT', async () => {
    jurisdiction.vatReturn = false;
    jurisdiction.vatReport = true;
    jurisdiction.code = 'DE';
    api.patch.mockReset().mockResolvedValue({ data: {} });
    serve(vatReturn({ rubrieken: { b81: 1000, b66: 38.7, b83: 151.3, m62: 0, m39: 0, r5a: 190, r5b: 38.7, r5g: 151.3 } }));
    const user = userEvent.setup();
    const write = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue();
    renderPanel();
    await user.click(await screen.findByRole('tab', { name: 'Return boxes' }));
    expect(await screen.findByRole('link', { name: /Open ELSTER/ })).toHaveAttribute('href', 'https://www.elster.de');
    await user.click(screen.getByRole('button', { name: 'Copy the amount of box 81' }));
    expect(write).toHaveBeenLastCalledWith('1000');
    await user.click(screen.getByRole('button', { name: 'Copy the amount of box 66' }));
    expect(write).toHaveBeenLastCalledWith('38,70');
    await user.type(screen.getByLabelText('Import VAT you paid (counts in box 62)'), '50');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() =>
      expect(api.patch).toHaveBeenCalledWith('/vat-returns/vr_1', { rubrieken: { m62: 50, m39: 0 } }),
    );
  });
});

describe('a French return, copied by hand', () => {
  it('copies whole euros and tells the two amounts of a line apart', async () => {
    jurisdiction.vatReturn = false;
    jurisdiction.vatReport = true;
    jurisdiction.code = 'FR';
    serve(vatReturn({ rubrieken: { bA1: 1000, b08: 1000, t08: 200, b16: 200, b28: 200, m22: 0, r5a: 200, r5b: 0, r5g: 200 } }));
    const user = userEvent.setup();
    const write = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue();
    renderPanel();
    await user.click(await screen.findByRole('tab', { name: 'Return boxes' }));
    expect(await screen.findByText(/option pour les débits/)).toBeInTheDocument();
    const [base, vat] = screen.getAllByRole('button', { name: 'Copy the amount of box 08' });
    expect(base).toHaveAccessibleDescription('At 20%, without VAT');
    expect(vat).toHaveAccessibleDescription('VAT at 20%');
    await user.click(vat);
    expect(write).toHaveBeenLastCalledWith('200');
  });
});
