import { renderToStaticMarkup } from 'react-dom/server';
import type { ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import type { ResellerRow } from './data';

interface DialogProps {
  title: string;
  submitLabel: string;
  invalidMessage?: string | null;
  destructive?: boolean;
  onSubmit: (reason: string) => unknown;
  successMessage: (data: { name: string }) => string;
  children?: ReactNode;
}

const shown = vi.hoisted(() => ({ dialog: null as unknown }));
const actions = vi.hoisted(() => ({
  addReseller: vi.fn(),
  setResellerShare: vi.fn(),
  suspendReseller: vi.fn(),
  approveCollecting: vi.fn(),
}));
vi.mock('@/actions/resellers', () => actions);
// The dialog itself opens in a portal, which static HTML leaves out.
vi.mock('@/components/billing/action-dialog', async (original) => ({
  ...(await original<object>()),
  ActionDialog: (props: DialogProps) => {
    shown.dialog = props;
    return <div>{props.children}</div>;
  },
}));

const { ResellerDialog, ResellersPage } = await import('./view');

const row: ResellerRow = {
  id: 'ptr_1',
  name: 'Brightdesk IT',
  country: 'NL',
  status: 'active',
  owner: 'sanne@one.test',
  collecting: 'asked',
  mayCollect: false,
  shareBps: 7000,
  customers: 3,
};

describe('ResellersPage', () => {
  it('shows what each reseller keeps, and what staff can do', () => {
    const html = renderToStaticMarkup(<ResellersPage resellers={[row]} canWrite />);
    for (const text of ['Brightdesk IT', 'sanne@one.test · NL', '30%', 'Asked to collect', 'Approve collecting', 'Change share', 'Add reseller']) {
      expect(html).toContain(text);
    }
  });

  it('only shows them to a viewer', () => {
    const html = renderToStaticMarkup(<ResellersPage resellers={[row]} canWrite={false} />);
    expect(html).toContain('30%');
    expect(html).not.toContain('Change share');
    expect(renderToStaticMarkup(<ResellersPage resellers={[]} canWrite={false} />)).toContain('No resellers yet.');
  });
});

describe('ResellerDialog', () => {
  const open = (dialog: Parameters<typeof ResellerDialog>[0]['dialog']) => {
    const html = renderToStaticMarkup(<ResellerDialog dialog={dialog} onClose={() => undefined} />);
    return { html, props: shown.dialog as DialogProps };
  };
  const done = { name: 'Brightdesk IT' };

  it('adds a reseller that keeps 25% unless staff say otherwise', () => {
    const { html, props } = open({ kind: 'add' });
    expect(html).toContain('value="25"');
    expect(props.invalidMessage).toBeNull();
    props.onSubmit('Signed');
    expect(actions.addReseller).toHaveBeenCalledWith({ name: '', owner: '', country: 'NL', keep: '25', reason: 'Signed' });
    expect(props.successMessage(done)).toContain('Brightdesk IT');
  });

  it('starts from the share the reseller has', () => {
    const { html, props } = open({ kind: 'share', row });
    expect(html).toContain('value="30"');
    expect(props.title).toContain('Brightdesk IT');
    props.onSubmit('New deal');
    expect(actions.setResellerShare).toHaveBeenCalledWith({ id: 'ptr_1', keep: '30', reason: 'New deal' });
    expect(props.successMessage(done)).toContain('30%');
  });

  it('approves collecting', () => {
    const { props } = open({ kind: 'approve', row });
    props.onSubmit('Checked');
    expect(actions.approveCollecting).toHaveBeenCalledWith({ id: 'ptr_1', reason: 'Checked' });
    expect(props.successMessage(done)).toContain('Brightdesk IT');
  });

  it('suspends an active reseller and ends the suspension of a suspended one', () => {
    const active = open({ kind: 'suspend', row }).props;
    expect(active.destructive).toBe(true);
    active.onSubmit('Unpaid');
    expect(actions.suspendReseller).toHaveBeenLastCalledWith({ id: 'ptr_1', suspend: true, reason: 'Unpaid' });

    const suspended = open({ kind: 'suspend', row: { ...row, status: 'suspended' } }).props;
    expect(suspended.destructive).toBe(false);
    suspended.onSubmit('Paid');
    expect(actions.suspendReseller).toHaveBeenLastCalledWith({ id: 'ptr_1', suspend: false, reason: 'Paid' });
    expect(suspended.successMessage(done)).not.toBe(active.successMessage(done));
  });
});
