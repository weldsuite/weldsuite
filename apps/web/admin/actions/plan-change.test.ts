// The staff plan change actions (ADR BILL-021): the write guard, the first
// check of the input, the call to the server's /internal/billing, and its
// answers in the console's language. The network is stubbed.

import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AdminIdentity } from '@/lib/auth';

const fake = vi.hoisted(() => ({ guard: vi.fn(), internal: vi.fn() }));

vi.mock('@tanstack/react-start/server-only', () => ({}));
vi.mock('@/lib/auth', () => ({ guardWrite: () => fake.guard() }));
vi.mock('@/lib/internal-api', () => ({ callInternalApi: (...args: unknown[]) => fake.internal(...args) }));
// createServerFn(...).validator(schema).handler(h) runs the schema, then h, as on the server.
vi.mock('@tanstack/react-start', () => ({
  createServerFn: () => ({
    validator: (schema: { parse: (input: unknown) => unknown }) => ({
      handler:
        (handle: (ctx: { data: unknown }) => unknown) =>
        ({ data }: { data: unknown }) =>
          handle({ data: schema.parse(data) }),
    }),
  }),
}));

const { changeWorkspacePlan, compWorkspace, uncompWorkspace } = await import('./plan-change');
const { en } = await import('@weldsuite/i18n/locales/en');
const d = en.admin.mollieBilling.planDialog;

const staff: AdminIdentity = { userId: 'usr_staff', email: 'staff@example.test', name: null, role: 'admin', isSuperAdmin: false };

const changed = {
  planId: 'plan_scale',
  planName: 'Scale',
  seats: 4,
  unitAmount: 1900,
  cycle: 'monthly',
  listPrice: 4000,
  periodEnd: '2026-12-14T10:00:00',
  droppedScheduled: true,
  undidCancel: false,
};

const change = { workspaceId: 'ws_acme', planId: 'plan_scale', seats: 4, unitAmount: 1900, reason: '  Agreed on the call  ' };

beforeEach(() => {
  fake.guard.mockReset();
  fake.internal.mockReset();
  fake.guard.mockResolvedValue({ ok: true, identity: staff });
});

describe('changeWorkspacePlan', () => {
  it('posts the change as the signed-in admin and hands back what the server did', async () => {
    fake.internal.mockResolvedValue({ ok: true, data: changed });
    await expect(changeWorkspacePlan(change)).resolves.toEqual({ ok: true, data: changed });
    expect(fake.internal).toHaveBeenCalledWith('POST', '/internal/billing/workspaces/ws_acme/plan', {
      identity: staff,
      copy: en.admin.licence.errors,
      body: { planId: 'plan_scale', seats: 4, unitAmount: 1900, reason: 'Agreed on the call' },
    });
  });

  it('stops at the write guard and at a reason that is too short', async () => {
    fake.guard.mockResolvedValue({ ok: false, error: 'Read-only' });
    await expect(changeWorkspacePlan(change)).resolves.toEqual({ ok: false, error: 'Read-only' });
    fake.guard.mockResolvedValue({ ok: true, identity: staff });
    await expect(changeWorkspacePlan({ ...change, reason: ' x ' })).resolves.toEqual({
      ok: false,
      error: en.admin.staff.errors.reason,
    });
    expect(fake.internal).not.toHaveBeenCalled();
  });

  it('refuses seats and prices out of range before calling the server', async () => {
    await expect(changeWorkspacePlan({ ...change, seats: 0 })).resolves.toEqual({ ok: false, error: d.errors.seats });
    await expect(changeWorkspacePlan({ ...change, unitAmount: -1 })).resolves.toEqual({ ok: false, error: d.errors.price });
    await expect(changeWorkspacePlan({ ...change, unitAmount: 1_000_001 })).resolves.toEqual({
      ok: false,
      error: d.errors.price,
    });
    expect(fake.internal).not.toHaveBeenCalled();
  });

  it('shows a refusal in the console’s language, and the server’s text for one it doesn’t know', async () => {
    fake.internal.mockResolvedValue({ ok: false, code: 'PAST_DUE', error: 'Acme is past due.' });
    await expect(changeWorkspacePlan(change)).resolves.toEqual({ ok: false, error: d.paidBlocked.pastDue });
    fake.internal.mockResolvedValue({ ok: false, code: 'SEATS', error: 'Too few', details: { min: 3, max: 10 } });
    await expect(changeWorkspacePlan(change)).resolves.toEqual({ ok: false, error: 'Pick between 3 and 10 seats.' });
    fake.internal.mockResolvedValue({ ok: false, code: 'SOMETHING_NEW', error: 'Server says no.' });
    await expect(changeWorkspacePlan(change)).resolves.toEqual({ ok: false, error: 'Server says no.' });
  });

  it('says so when the internal API isn’t configured or answers something else', async () => {
    fake.internal.mockResolvedValue({ ok: false, code: 'NOT_CONFIGURED', error: 'x' });
    await expect(changeWorkspacePlan(change)).resolves.toEqual({ ok: false, error: en.admin.licence.errors.apiNotConfigured });
    fake.internal.mockResolvedValue({ ok: true, data: { planId: 'plan_scale' } });
    await expect(changeWorkspacePlan(change)).resolves.toEqual({ ok: false, error: en.admin.licence.errors.notUnderstood });
  });

  it('refuses input that isn’t whole numbers for a named workspace', () => {
    expect(() => changeWorkspacePlan({ ...change, seats: 2.5 })).toThrow();
    expect(() => changeWorkspacePlan({ ...change, workspaceId: '' })).toThrow();
  });
});

describe('compWorkspace', () => {
  const comp = { workspaceId: 'ws_acme', planId: 'plan_business', seats: 3, until: '2027-06-30', reason: 'Partner' };

  it('posts the comp, with or without a plan', async () => {
    fake.internal.mockResolvedValue({ ok: true, data: { message: 'Comped' } });
    await expect(compWorkspace(comp)).resolves.toEqual({ ok: true, data: null });
    await expect(compWorkspace({ ...comp, planId: null, seats: null, until: null })).resolves.toEqual({ ok: true, data: null });
    expect(fake.internal).toHaveBeenNthCalledWith(1, 'POST', '/internal/billing/workspaces/ws_acme/comp', {
      identity: staff,
      copy: en.admin.licence.errors,
      body: { planId: 'plan_business', seats: 3, until: '2027-06-30', reason: 'Partner' },
    });
    expect(fake.internal.mock.calls[1][2].body).toEqual({ planId: null, seats: null, until: null, reason: 'Partner' });
  });

  it('checks the seats, the date and the guard first', async () => {
    await expect(compWorkspace({ ...comp, seats: 0 })).resolves.toEqual({ ok: false, error: d.errors.seats });
    await expect(compWorkspace({ ...comp, until: '30-06-2027' })).resolves.toEqual({ ok: false, error: d.errors.until });
    fake.guard.mockResolvedValue({ ok: false, error: 'Not authorized' });
    await expect(compWorkspace(comp)).resolves.toEqual({ ok: false, error: 'Not authorized' });
    expect(fake.internal).not.toHaveBeenCalled();
  });

  it('passes a refusal on', async () => {
    fake.internal.mockResolvedValue({ ok: false, code: 'REFUSED', error: 'Acme already has a comp.' });
    await expect(compWorkspace(comp)).resolves.toEqual({ ok: false, error: 'Acme already has a comp.' });
  });
});

describe('uncompWorkspace', () => {
  it('ends the comp, or says why not', async () => {
    fake.internal.mockResolvedValue({ ok: true, data: { message: 'Ended' } });
    await expect(uncompWorkspace({ workspaceId: 'ws_acme', reason: 'Partnership over' })).resolves.toEqual({
      ok: true,
      data: null,
    });
    expect(fake.internal).toHaveBeenCalledWith('POST', '/internal/billing/workspaces/ws_acme/uncomp', {
      identity: staff,
      copy: en.admin.licence.errors,
      body: { reason: 'Partnership over' },
    });
    fake.internal.mockResolvedValue({ ok: false, code: 'NOT_FOUND', error: 'No such workspace' });
    await expect(uncompWorkspace({ workspaceId: 'ws_x', reason: 'Partnership over' })).resolves.toEqual({
      ok: false,
      error: d.errors.notFound,
    });
    fake.guard.mockResolvedValue({ ok: false, error: 'Read-only' });
    await expect(uncompWorkspace({ workspaceId: 'ws_acme', reason: 'Partnership over' })).resolves.toEqual({
      ok: false,
      error: 'Read-only',
    });
  });
});
