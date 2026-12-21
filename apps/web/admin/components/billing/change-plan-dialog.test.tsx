// The Change plan and End comp dialogs (ADR BILL-021), in node: the dialog
// shell and the form controls are stand-ins that render inline and keep their
// handlers, so a test can submit the form and use the fields.

import { createElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ActionResult } from '@/actions/workspaces';
import type { MollieBillingAccount, PlanOption, WorkspaceBilling } from '@/lib/billing-types';

type DialogProps = {
  title: ReactNode;
  description?: ReactNode;
  submitLabel: string;
  children?: ReactNode;
  onSubmit: (reason: string) => Promise<ActionResult<unknown>>;
  successMessage: string | ((data: unknown) => string);
};
type InputProps = {
  id: string;
  value: string;
  onChange: (e: { target: { value: string } }) => void;
  onBlur: () => void;
  'aria-describedby'?: string;
};

const seen = vi.hoisted(() => ({
  dialog: null as DialogProps | null,
  inputs: {} as Record<string, InputProps>,
  selects: [] as Array<(value: string) => void>,
  buttons: {} as Record<string, () => void>,
  mode: null as ((value: string) => void) | null,
}));
const server = vi.hoisted(() => ({
  changeWorkspacePlan: vi.fn(),
  compWorkspace: vi.fn(),
  uncompWorkspace: vi.fn(),
}));

vi.mock('@/components/billing/action-dialog', () => ({
  ActionDialog: (props: DialogProps) => {
    seen.dialog = props;
    return createElement('section', null, props.title, props.description, props.submitLabel, props.children);
  },
  Field: ({ label, htmlFor, children }: { label: ReactNode; htmlFor?: string; children: ReactNode }) =>
    createElement('div', null, createElement('label', { htmlFor }, label), children),
}));
vi.mock('@weldsuite/ui/components/input', () => ({
  Input: (props: InputProps) => {
    seen.inputs[props.id] = props;
    return createElement('input', { id: props.id, defaultValue: props.value, 'aria-describedby': props['aria-describedby'] });
  },
}));
vi.mock('@weldsuite/ui/components/button', () => ({
  Button: ({ children, onClick }: { children: ReactNode; onClick: () => void }) => {
    seen.buttons[String(children)] = onClick;
    return createElement('button', { type: 'button' }, children);
  },
}));
vi.mock('@weldsuite/ui/components/segmented-control', () => ({
  SegmentedControl: ({ options, onChange }: { options: Array<{ label: string }>; onChange: (v: string) => void }) => {
    seen.mode = onChange;
    return createElement('div', null, options.map((o) => o.label).join(' | '));
  },
}));
vi.mock('@weldsuite/ui/components/select', () => ({
  Select: ({ children, onValueChange }: { children: ReactNode; onValueChange: (v: string) => void }) => {
    seen.selects.push(onValueChange);
    return createElement('div', null, children);
  },
  SelectTrigger: ({ id, children }: { id: string; children: ReactNode }) => createElement('div', { id }, children),
  SelectValue: () => null,
  SelectContent: ({ children }: { children: ReactNode }) => createElement('ul', null, children),
  SelectItem: ({ value, children }: { value: string; children: ReactNode }) => createElement('li', { 'data-value': value }, children),
}));
vi.mock('@/actions/plan-change', () => server);

const { ChangePlanDialog, EndCompDialog } = await import('./change-plan-dialog');
const { en } = await import('@weldsuite/i18n/locales/en');
const c = en.admin.mollieBilling;
const d = c.planDialog;

const plan = (id: string, over: Partial<PlanOption> = {}): PlanOption => ({
  id,
  name: id.replace('plan_', '').replace(/^./, (ch) => ch.toUpperCase()),
  slug: id.replace('plan_', ''),
  priceMonthly: '25.00',
  priceYearly: '250.00',
  currency: 'EUR',
  maxUsers: null,
  isActive: true,
  ...over,
});
const plans = [
  plan('plan_free', { priceMonthly: '0', priceYearly: '0' }),
  plan('plan_business'),
  plan('plan_scale', { priceMonthly: '40.00', priceYearly: '400.00', maxUsers: 10 }),
  plan('plan_custom', { priceMonthly: '0', priceYearly: '0' }),
];

const PERIOD_END = '2099-01-14T10:00:00.000Z';

const billing = (over: Partial<WorkspaceBilling> = {}): WorkspaceBilling => ({
  workspaceId: 'ws_acme',
  planId: 'plan_business',
  planName: 'Business',
  purchasedSeats: 3,
  subscriptionStatus: 'active',
  subscriptionCycle: 'monthly',
  currentPeriodEnd: PERIOD_END,
  cancelAtPeriodEnd: false,
  paidPlanRequired: true,
  trialExpiredAt: null,
  paywallDeletionAt: null,
  comp: null,
  ...over,
});

const account = (over: Partial<MollieBillingAccount> = {}): MollieBillingAccount => ({
  customerId: 'cst_1',
  mandateId: 'mdt_1',
  mandateMethod: 'creditcard',
  mandateLabel: 'Visa •••• 4242',
  unitAmount: 2000,
  currency: 'EUR',
  anchorDay: 14,
  nextChargeAt: PERIOD_END,
  scheduled: null,
  pastDue: null,
  ...over,
});

const comp = { grantedAt: '2026-12-01T00:00:00.000Z', endsAt: null, grantedBy: 'staff@example.test', reason: 'Partner' };

function render(
  over: { billing?: Partial<WorkspaceBilling>; account?: MollieBillingAccount | null; inUse?: number } = {},
): string {
  return renderToStaticMarkup(
    createElement(ChangePlanDialog, {
      workspace: {
        workspaceId: 'ws_acme',
        name: 'Acme',
        billing: billing(over.billing),
        account: over.account === undefined ? account() : over.account,
        inUse: over.inUse ?? 2,
      },
      plans,
      onClose: () => undefined,
    }),
  );
}

beforeEach(() => {
  seen.dialog = null;
  seen.inputs = {};
  seen.selects = [];
  seen.buttons = {};
  seen.mode = null;
  server.changeWorkspacePlan.mockReset();
  server.compWorkspace.mockReset();
  server.uncompWorkspace.mockReset();
});

describe('ChangePlanDialog, paid', () => {
  it('opens on the paid form with the current plan, seats and price', () => {
    const html = render();
    expect(html).toContain('Move Acme to another plan');
    expect(html).toContain('Now on Business, 3 seats at €20.00 per seat per month.');
    expect(html).toContain('List price: €25.00 per seat per month.');
    expect(html).toContain('3 × €20.00 = €60.00 per month');
    expect(html).toContain('The plan and seats change now.');
    expect(html).toContain('14 Jan 2099');
    expect(html).toContain('The workspace stays on monthly billing.');
    expect(html).toContain('At least 2, one for each member.');
    // Free isn't offered for a paid plan.
    expect(html).not.toContain('data-value="plan_free"');
    expect(html).toContain('data-value="plan_scale"');
    expect(seen.inputs['plan-change-seats'].value).toBe('3');
    expect(seen.inputs['plan-change-price'].value).toBe('20');
    expect(seen.inputs['plan-change-seats']['aria-describedby']).toBe('plan-change-seats-hint');
    expect(seen.dialog?.submitLabel).toBe(d.submit);
    expect(html).not.toContain(d.undoesCancel);
  });

  it('warns about what the change replaces, prices a year, and says when seats are free', () => {
    const html = render({
      billing: { subscriptionCycle: 'yearly', cancelAtPeriodEnd: true },
      account: account({ unitAmount: 0, scheduled: { planId: 'plan_scale', planName: 'Scale', seats: 5, cycle: null } }),
    });
    expect(html).toContain('€0.00 per seat per year');
    expect(html).toContain('The workspace stays on yearly billing.');
    expect(html).toContain('The change the customer scheduled for 14 Jan 2099 is dropped.');
    expect(html).toContain(d.undoesCancel);
    expect(html).toContain(c.seatPriceDialog.free);
    expect(html).toContain(c.seatPriceDialog.useList);
  });

  it('says when the plan has no list price, and the most seats it allows', () => {
    const html = render({ billing: { planId: 'plan_custom', planName: 'Custom' } });
    expect(html).toContain(d.onRequest);
    expect(html).not.toContain(c.seatPriceDialog.useList);
    const scale = render({ billing: { planId: 'plan_scale', planName: 'Scale' } });
    expect(scale).toContain('From 2, one for each member, to 10, the most this plan allows.');
  });

  it('refuses to send the plan the workspace already has', async () => {
    render();
    await expect(seen.dialog!.onSubmit('Agreed on the call')).resolves.toEqual({ ok: false, error: d.errors.unchanged });
    expect(server.changeWorkspacePlan).not.toHaveBeenCalled();
  });

  it('refuses too few seats', async () => {
    render({ inUse: 5 });
    await expect(seen.dialog!.onSubmit('Agreed on the call')).resolves.toEqual({
      ok: false,
      error: 'It needs at least 5 seats for the members and open invitations it has.',
    });
  });

  it('sends a valid change to the server', async () => {
    server.changeWorkspacePlan.mockResolvedValue({ ok: true, data: null });
    // No seats bought yet: the form starts at one seat, so it is a change.
    render({ billing: { purchasedSeats: 0 }, inUse: 1 });
    await seen.dialog!.onSubmit('Agreed on the call');
    expect(server.changeWorkspacePlan).toHaveBeenCalledWith({
      workspaceId: 'ws_acme',
      planId: 'plan_business',
      seats: 1,
      unitAmount: 2000,
      reason: 'Agreed on the call',
    });
  });

  it('names the new plan on success', () => {
    render();
    const success = seen.dialog!.successMessage as (data: unknown) => string;
    expect(success({ planName: 'Scale' })).toBe('Acme is now on Scale.');
    expect(success(null)).toBe(d.comp.success);
  });

  it('keeps its handlers working: plan, seats, price, list price and mode', () => {
    render();
    expect(() => {
      seen.selects[0]('plan_scale');
      seen.selects[0]('plan_business');
      seen.selects[0]('plan_custom');
      seen.inputs['plan-change-seats'].onChange({ target: { value: '4' } });
      seen.inputs['plan-change-seats'].onBlur();
      seen.inputs['plan-change-price'].onChange({ target: { value: '19' } });
      seen.inputs['plan-change-price'].onBlur();
      seen.buttons[c.seatPriceDialog.useList]?.();
      seen.mode?.('comp');
    }).not.toThrow();
  });
});

describe('ChangePlanDialog, comp', () => {
  it('opens on the comp form for a workspace that doesn’t pay through Mollie', () => {
    const html = render({ account: null, billing: { planId: null, planName: null, subscriptionStatus: null } });
    expect(html).toContain(d.comp.explain);
    expect(html).toContain('data-value="plan_business"');
    expect(html).not.toContain('data-value="plan_free"');
    expect(seen.inputs['plan-change-comp-seats'].value).toBe('3');
    expect(seen.inputs['plan-change-until'].value).toBe('');
    expect(seen.dialog?.submitLabel).toBe(d.comp.submit);
  });

  it('sends the comp with its plan and seats, open-ended', async () => {
    server.compWorkspace.mockResolvedValue({ ok: true, data: null });
    render({ account: null });
    await seen.dialog!.onSubmit('Partner');
    expect(server.compWorkspace).toHaveBeenCalledWith({
      workspaceId: 'ws_acme',
      planId: 'plan_business',
      seats: 3,
      until: null,
      reason: 'Partner',
    });
  });

  it('comps a workspace renewing on Mollie without a payment method with a plan and seats', async () => {
    server.compWorkspace.mockResolvedValue({ ok: true, data: null });
    // Moved from Global, past its renewal with no card added.
    const html = render({
      account: account({ customerId: null, mandateId: null, mandateMethod: null, mandateLabel: null }),
      billing: { subscriptionStatus: 'past_due', currentPeriodEnd: '2020-01-14T10:00:00.000Z' },
    });
    expect(html).toContain(d.comp.explain);
    expect(html).toContain('the comp replaces its renewal on 14 Jan 2099');
    expect(html).not.toContain('It keeps Business');
    expect(seen.inputs['plan-change-comp-seats'].value).toBe('3');
    expect(seen.dialog?.submitLabel).toBe(d.comp.submit);
    expect(html).toContain('data-value="plan_scale"');
    await seen.dialog!.onSubmit('Partner');
    expect(server.compWorkspace).toHaveBeenCalledWith({
      workspaceId: 'ws_acme',
      planId: 'plan_business',
      seats: 3,
      until: null,
      reason: 'Partner',
    });
  });

  it('refuses an end date that has passed', async () => {
    render({ account: null, billing: { comp: { ...comp, endsAt: '2020-01-01T00:00:00.000Z' } } });
    await expect(seen.dialog!.onSubmit('Partner')).resolves.toEqual({ ok: false, error: d.errors.until });
    expect(server.compWorkspace).not.toHaveBeenCalled();
  });

  it('keeps the paid plan of a comped workspace paying through Mollie, and replaces its comp', async () => {
    server.compWorkspace.mockResolvedValue({ ok: true, data: null });
    const html = render({ billing: { comp: { ...comp, endsAt: '2099-06-30T00:00:00.000Z' } } });
    expect(html).toContain('It keeps Business with 3 seats');
    expect(html).toContain(d.comp.replaces);
    expect(seen.inputs['plan-change-comp-seats']).toBeUndefined();
    await seen.dialog!.onSubmit('Partner');
    expect(server.compWorkspace).toHaveBeenCalledWith({
      workspaceId: 'ws_acme',
      planId: null,
      seats: null,
      until: '2099-06-30',
      reason: 'Partner',
    });
  });

  it('keeps its handlers working: plan, seats and date', () => {
    render({ account: null });
    expect(() => {
      seen.selects[0]('plan_scale');
      seen.inputs['plan-change-comp-seats'].onChange({ target: { value: '4' } });
      seen.inputs['plan-change-comp-seats'].onBlur();
      seen.inputs['plan-change-until'].onChange({ target: { value: '2027-06-30' } });
      seen.inputs['plan-change-until'].onBlur();
    }).not.toThrow();
  });
});

describe('EndCompDialog', () => {
  const end = (acct: MollieBillingAccount | null) =>
    renderToStaticMarkup(
      createElement(EndCompDialog, {
        workspace: { workspaceId: 'ws_acme', name: 'Acme', billing: billing({ comp }), account: acct, inUse: 2 },
        onClose: () => undefined,
      }),
    );

  it('says whether the workspace pays again or its plan ends', () => {
    expect(end(account())).toContain(d.endComp.descriptionPaying);
    expect(end(null)).toContain(d.endComp.descriptionFree);
  });

  it('ends the comp on the server', async () => {
    server.uncompWorkspace.mockResolvedValue({ ok: true, data: null });
    end(null);
    await seen.dialog!.onSubmit('Partnership over');
    expect(server.uncompWorkspace).toHaveBeenCalledWith({ workspaceId: 'ws_acme', reason: 'Partnership over' });
  });
});
