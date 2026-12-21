// Where Change plan and End comp sit: the workspace page's plan card and each
// workspace on the user page. The dialogs are stand-ins; the buttons keep
// their handlers.

import { createElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { WorkspaceBilling } from '@/lib/billing-types';
import type { PlanDialogWorkspace } from './change-plan-dialog';

const seen = vi.hoisted(() => ({ buttons: {} as Record<string, () => void> }));

vi.mock('@weldsuite/ui/components/button', () => ({
  Button: ({ children, onClick }: { children: ReactNode; onClick: () => void }) => {
    seen.buttons[String(children)] = onClick;
    return createElement('button', { type: 'button' }, children);
  },
}));
vi.mock('@/components/billing/change-plan-dialog', () => ({
  ChangePlanDialog: () => createElement('div', null, 'change dialog'),
  EndCompDialog: () => createElement('div', null, 'end comp dialog'),
}));

const { SubscriptionCard } = await import('@/app/workspaces/[id]/billing/subscription-card');
const { PlanActions } = await import('@/app/users/[id]/plan-actions');
const { en } = await import('@weldsuite/i18n/locales/en');
const d = en.admin.mollieBilling.planDialog;

const billing = (over: Partial<WorkspaceBilling> = {}): WorkspaceBilling => ({
  workspaceId: 'ws_acme',
  planId: 'plan_business',
  planName: 'Business',
  purchasedSeats: 3,
  subscriptionStatus: 'active',
  subscriptionCycle: 'monthly',
  currentPeriodEnd: '2099-01-14T10:00:00.000Z',
  cancelAtPeriodEnd: false,
  paidPlanRequired: true,
  trialExpiredAt: null,
  paywallDeletionAt: null,
  comp: null,
  ...over,
});
const comp = { grantedAt: '2026-12-01T00:00:00.000Z', endsAt: null, grantedBy: 'staff@example.test', reason: 'Partner' };
const workspace = (over: Partial<WorkspaceBilling> = {}): PlanDialogWorkspace => ({
  workspaceId: 'ws_acme',
  name: 'Acme',
  billing: billing(over),
  account: null,
  inUse: 2,
});

beforeEach(() => {
  seen.buttons = {};
});

describe('SubscriptionCard', () => {
  it('offers Change plan to a writer, with the hint on what runs from the CLI', () => {
    const html = renderToStaticMarkup(createElement(SubscriptionCard, { workspace: workspace(), plans: [], canWrite: true }));
    expect(html).toContain(d.title);
    expect(html).toContain(en.admin.mollieBilling.readOnlyHint);
    expect(html).not.toContain(d.endComp.title);
    expect(() => seen.buttons[d.title]()).not.toThrow();
  });

  it('offers End comp on a comped workspace, and nothing to a viewer', () => {
    const comped = renderToStaticMarkup(
      createElement(SubscriptionCard, { workspace: workspace({ comp }), plans: [], canWrite: true }),
    );
    expect(comped).toContain(d.endComp.title);
    expect(() => seen.buttons[d.endComp.title]()).not.toThrow();

    seen.buttons = {};
    const viewer = renderToStaticMarkup(
      createElement(SubscriptionCard, { workspace: workspace({ comp }), plans: [], canWrite: false }),
    );
    expect(viewer).not.toContain(d.title);
    expect(seen.buttons).toEqual({});
  });
});

describe('PlanActions', () => {
  it('offers Change plan, and End comp while the workspace is comped', () => {
    expect(renderToStaticMarkup(createElement(PlanActions, { workspace: workspace(), plans: [] }))).not.toContain(
      d.endComp.title,
    );
    const html = renderToStaticMarkup(createElement(PlanActions, { workspace: workspace({ comp }), plans: [] }));
    expect(html).toContain(d.title);
    expect(html).toContain(d.endComp.title);
    expect(() => {
      seen.buttons[d.title]();
      seen.buttons[d.endComp.title]();
    }).not.toThrow();
    expect(html).not.toContain('change dialog');
  });
});
