import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { en } from '@weldsuite/i18n/locales/en';
import { interpolate } from '@weldsuite/i18n/provider';
import type { Delegation } from '@weldsuite/app-api-client/domains/flow-approvals';

const mocks = vi.hoisted(() => ({
  createAsync: vi.fn(),
  remove: vi.fn(),
  createPending: { value: false },
  delegations: { value: undefined as { given: unknown[]; received: unknown[] } | undefined },
  toast: { success: vi.fn(), error: vi.fn() },
}));
const i18n = { language: 'en', t: en, format: interpolate, plural: () => '' };

vi.mock('@/lib/i18n/provider', () => ({ useI18n: () => i18n }));
vi.mock('sonner', () => ({ toast: mocks.toast }));
vi.mock('@/hooks/queries/use-flow-approvals-queries', () => ({
  useCreateDelegation: () => ({ mutateAsync: mocks.createAsync, isPending: mocks.createPending.value }),
  useDeleteDelegation: () => ({ mutate: mocks.remove, isPending: false }),
  useDelegations: () => ({ data: mocks.delegations.value }),
}));

import { DelegationDialog } from './delegation-dialog';

const copy = en.flowApprovals.reviews.delegation;
const nameOf = (id: string | null | undefined) => `name-${id}`;
const members = [
  { userId: 'u1', name: 'Me Myself' },
  { userId: 'u2', name: 'Ada Lovelace' },
  { userId: 'u3', name: 'Grace Hopper' },
];

const delegation = (overrides: Partial<Delegation> = {}): Delegation => ({
  id: 'd1',
  memberId: 'u1',
  delegateId: 'u2',
  startsAt: '2026-12-20T00:00:00.000Z',
  endsAt: '2026-12-24T00:00:00.000Z',
  createdBy: 'u1',
  createdAt: '2026-12-01T00:00:00.000Z',
  updatedAt: '2026-12-01T00:00:00.000Z',
  ...overrides,
});

describe('DelegationDialog', () => {
  // Radix Select reads pointer capture, which jsdom lacks.
  beforeAll(() => {
    Element.prototype.hasPointerCapture ??= () => false;
    Element.prototype.setPointerCapture ??= () => undefined;
    Element.prototype.releasePointerCapture ??= () => undefined;
  });

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date(2026, 11, 18, 12, 0, 0) });
    mocks.createAsync.mockReset().mockResolvedValue({});
    mocks.remove.mockReset();
    mocks.toast.success.mockReset();
    mocks.toast.error.mockReset();
    mocks.createPending.value = false;
    mocks.delegations.value = { given: [], received: [] };
  });
  afterEach(() => vi.useRealTimers());

  const setup = (open = true) => {
    const onOpenChange = vi.fn();
    render(<DelegationDialog open={open} onOpenChange={onOpenChange} members={members} currentUserId="u1" nameOf={nameOf} />);
    return onOpenChange;
  };
  const user = () => userEvent.setup({ advanceTimers: () => undefined });

  const chooseMember = async (u: ReturnType<typeof user>, name: string) => {
    await u.click(screen.getByRole('combobox'));
    await u.click(await screen.findByRole('option', { name }));
  };

  /** Opens a date field's calendar and picks the day of December 2026. */
  const pickDay = async (u: ReturnType<typeof user>, label: string, day: number) => {
    await u.click(screen.getByLabelText(label));
    const grid = await screen.findByRole('grid');
    await u.click(within(grid).getByRole('button', { name: new RegExp(`December ${day}\\w\\w, 2026`) }));
  };

  it('renders nothing while closed', () => {
    setup(false);
    expect(screen.queryByText(copy.title)).toBeNull();
  });

  it('lists the members except the signed-in one', async () => {
    setup();
    const u = user();
    expect(screen.getByText(copy.title)).toBeTruthy();
    await u.click(screen.getByRole('combobox'));
    const options = await screen.findAllByRole('option');
    expect(options.map((option) => option.textContent)).toEqual(['Ada Lovelace', 'Grace Hopper']);
  });

  it('shows the validation error when no member is chosen and does not submit', async () => {
    setup();
    const u = user();
    await u.click(screen.getByRole('button', { name: copy.create }));
    expect((await screen.findByRole('alert')).textContent).toBe(copy.delegateRequired);
    expect(mocks.createAsync).not.toHaveBeenCalled();
  });

  it('creates a delegation for today by default and shows a success toast', async () => {
    setup();
    const u = user();
    await chooseMember(u, 'Grace Hopper');
    await u.click(screen.getByRole('button', { name: copy.create }));
    await waitFor(() => expect(mocks.createAsync).toHaveBeenCalledTimes(1));
    expect(mocks.createAsync).toHaveBeenCalledWith({
      delegateId: 'u3',
      startsAt: new Date('2026-12-18T00:00:00').toISOString(),
      endsAt: new Date('2026-12-18T23:59:59').toISOString(),
    });
    await waitFor(() => expect(mocks.toast.success).toHaveBeenCalledWith(copy.created));
  });

  it('sends the days picked in the calendars', async () => {
    setup();
    const u = user();
    await chooseMember(u, 'Ada Lovelace');
    await pickDay(u, copy.start, 20);
    await pickDay(u, copy.end, 24);
    await u.click(screen.getByRole('button', { name: copy.create }));
    await waitFor(() =>
      expect(mocks.createAsync).toHaveBeenCalledWith({
        delegateId: 'u2',
        startsAt: new Date('2026-12-20T00:00:00').toISOString(),
        endsAt: new Date('2026-12-24T23:59:59').toISOString(),
      }),
    );
  });

  it('disables the days before From in the Until calendar', async () => {
    setup();
    const u = user();
    await pickDay(u, copy.start, 20);
    await u.click(screen.getByLabelText(copy.end));
    const grid = await screen.findByRole('grid');
    expect(within(grid).getByRole('button', { name: /December 19\w\w, 2026/ }).hasAttribute('disabled')).toBe(true);
    expect(within(grid).getByRole('button', { name: /December 21\w\w, 2026/ }).hasAttribute('disabled')).toBe(false);
  });

  it('refuses an end before the start', async () => {
    setup();
    const u = user();
    await chooseMember(u, 'Ada Lovelace');
    await pickDay(u, copy.start, 22);
    await u.click(screen.getByRole('button', { name: copy.create }));
    expect((await screen.findByRole('alert')).textContent).toBe(copy.periodInvalid);
    expect(mocks.createAsync).not.toHaveBeenCalled();
  });

  it('clears a day by picking it again and then asks for a valid period', async () => {
    setup();
    const u = user();
    await chooseMember(u, 'Ada Lovelace');
    await pickDay(u, copy.end, 18);
    await u.click(screen.getByRole('button', { name: copy.create }));
    const alerts = await screen.findAllByRole('alert');
    expect(alerts.map((alert) => alert.textContent)).toContain(copy.periodInvalid);
    expect(mocks.createAsync).not.toHaveBeenCalled();
  });

  it('shows an error toast and keeps the form when saving fails', async () => {
    mocks.createAsync.mockRejectedValue(new Error('nope'));
    setup();
    const u = user();
    await chooseMember(u, 'Ada Lovelace');
    await u.click(screen.getByRole('button', { name: copy.create }));
    await waitFor(() => expect(mocks.toast.error).toHaveBeenCalledWith(copy.failed));
    expect(mocks.toast.success).not.toHaveBeenCalled();
  });

  it('closes from the Close button', async () => {
    const onOpenChange = setup();
    const close = screen
      .getAllByRole('button', { name: en.flowApprovals.common.close })
      .find((button) => button.closest('[data-slot="dialog-footer"]'));
    await user().click(close as HTMLElement);
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it('disables the submit button while saving', () => {
    mocks.createPending.value = true;
    setup();
    expect((screen.getByRole('button', { name: copy.create }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('says there are no delegations when none are in force or still loading', () => {
    mocks.delegations.value = undefined;
    setup();
    expect(screen.getByText(copy.none)).toBeTruthy();
  });

  it('lists given and received delegations, and ends a given one', async () => {
    mocks.delegations.value = {
      given: [delegation()],
      received: [delegation({ id: 'd2', memberId: 'u3', delegateId: 'u1' })],
    };
    mocks.remove.mockImplementation((_id: string, options?: { onSuccess?: () => void }) => options?.onSuccess?.());
    setup();
    expect(screen.queryByText(copy.none)).toBeNull();
    expect(screen.getByText(copy.given)).toBeTruthy();
    expect(screen.getByText(copy.received)).toBeTruthy();
    expect(screen.getByText(/name-u2 ·/)).toBeTruthy();
    expect(screen.getByText(/name-u3 ·/)).toBeTruthy();
    const endButtons = screen.getAllByRole('button', { name: copy.endAction });
    expect(endButtons).toHaveLength(1);
    await user().click(endButtons[0]);
    expect(mocks.remove).toHaveBeenCalledWith('d1', expect.objectContaining({ onSuccess: expect.any(Function) }));
    expect(mocks.toast.success).toHaveBeenCalledWith(copy.ended);
  });
});
