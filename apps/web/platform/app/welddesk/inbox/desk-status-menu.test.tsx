/**
 * The agent's status button above the inbox list: Available / Away for
 * teammates in the auto-assignment rotation, "Take calls" where telephony is
 * set up, and nothing at all when neither applies.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { en } from '@weldsuite/i18n/locales/en';
import type { DeskAssignmentSettings } from '@/hooks/queries/use-desk-queries';
import type { DeskTakeCalls } from '@/components/welddesk/phone/desk-take-calls';

const m = vi.hoisted(() => ({
  assignment: undefined as DeskAssignmentSettings | undefined,
  setAway: { mutateAsync: vi.fn(async (_away: boolean) => undefined), isPending: false },
  takeCalls: {
    configured: false,
    on: false,
    status: 'off',
    disabled: false,
    change: async () => undefined,
    retry: () => undefined,
  } as DeskTakeCalls,
  toast: { success: vi.fn(), error: vi.fn() },
}));

vi.mock('sonner', () => ({ toast: m.toast }));
vi.mock('@/lib/i18n', async () => {
  const { en: english } = await import('@weldsuite/i18n/locales/en');
  return { getTranslations: (ns: keyof typeof english) => english[ns] };
});
vi.mock('@/hooks/queries/use-desk-queries', () => ({
  useDeskAssignment: () => ({ data: m.assignment }),
  useSetDeskAway: () => m.setAway,
}));
// The softphone's switch is tested with the phone pieces: here it shows that it was given the state.
vi.mock('@/components/welddesk/phone/desk-take-calls', () => ({
  useDeskTakeCalls: () => m.takeCalls,
  takeCallsTone: (status: string) => `tone-${status}`,
  DeskTakeCallsMenuItems: ({ takeCalls }: { takeCalls: DeskTakeCalls }) =>
    takeCalls.configured ? <div data-testid="take-calls-items">{takeCalls.on ? 'on' : 'off'}</div> : null,
}));

import { DeskStatusMenu } from './desk-status-menu';

const ta = en.deskInbox2.assignment;
const tc = en.helpdesk.phone.takeCalls;

function assignment(overrides: Partial<DeskAssignmentSettings> = {}, me = { inRotation: true, away: false }): DeskAssignmentSettings {
  return { mode: 'round_robin', memberIds: ['user_me'], awayMemberIds: [], maxOpenPerMember: null, me, ...overrides };
}

function takeCalls(overrides: Partial<DeskTakeCalls> = {}): DeskTakeCalls {
  return { ...m.takeCalls, configured: true, ...overrides };
}

function trigger() {
  return screen.getByTestId('desk-inbox-status');
}

function openMenu() {
  fireEvent.keyDown(trigger(), { key: 'Enter' });
}

beforeEach(() => {
  m.assignment = undefined;
  m.setAway = { mutateAsync: vi.fn(async (_away: boolean) => undefined), isPending: false };
  m.takeCalls = { configured: false, on: false, status: 'off', disabled: false, change: async () => undefined, retry: () => undefined };
  m.toast.success.mockReset();
  m.toast.error.mockReset();
});
afterEach(cleanup);

describe('DeskStatusMenu', () => {
  it.each([
    ['the assignment settings have not loaded', undefined],
    ['auto-assignment is off', assignment({ mode: 'off' })],
    ['the agent is not in the rotation', assignment({}, { inRotation: false, away: false })],
  ])('shows nothing when %s and telephony is not set up', (_case, settings) => {
    m.assignment = settings;
    const { container } = render(<DeskStatusMenu />);

    expect(container).toBeEmptyDOMElement();
  });

  it('shows the agent as available, with Available checked and no Take calls', () => {
    m.assignment = assignment();
    render(<DeskStatusMenu />);

    expect(trigger()).toHaveTextContent(ta.available);
    expect(trigger()).toHaveAttribute('title', ta.yourStatus);
    expect(trigger().querySelector('svg')).toBeNull();

    openMenu();
    expect(screen.getByTestId('desk-status-available')).toHaveAttribute('aria-checked', 'true');
    expect(screen.getByTestId('desk-status-away')).toHaveAttribute('aria-checked', 'false');
    expect(screen.getByTestId('desk-status-away')).toHaveAttribute('title', ta.yourStatusAway);
    expect(screen.queryByRole('separator')).toBeNull();
    expect(screen.queryByTestId('take-calls-items')).toBeNull();
  });

  it('shows the agent as away, with Away checked', () => {
    m.assignment = assignment({}, { inRotation: true, away: true });
    render(<DeskStatusMenu />);

    expect(trigger()).toHaveTextContent(ta.away);
    openMenu();
    expect(screen.getByTestId('desk-status-away')).toHaveAttribute('aria-checked', 'true');
    expect(screen.getByTestId('desk-status-available')).toHaveAttribute('aria-checked', 'false');
  });

  it('goes away and says so', async () => {
    m.assignment = assignment();
    render(<DeskStatusMenu />);

    openMenu();
    fireEvent.click(screen.getByTestId('desk-status-away'));

    expect(m.setAway.mutateAsync).toHaveBeenCalledWith(true);
    await waitFor(() => expect(m.toast.success).toHaveBeenCalledWith(ta.nowAway));
  });

  it('comes back from away and says so', async () => {
    m.assignment = assignment({}, { inRotation: true, away: true });
    render(<DeskStatusMenu />);

    openMenu();
    fireEvent.click(screen.getByTestId('desk-status-available'));

    expect(m.setAway.mutateAsync).toHaveBeenCalledWith(false);
    await waitFor(() => expect(m.toast.success).toHaveBeenCalledWith(ta.nowAvailable));
  });

  it('changes nothing when the agent picks the status they already have', () => {
    m.assignment = assignment();
    render(<DeskStatusMenu />);

    openMenu();
    fireEvent.click(screen.getByTestId('desk-status-available'));

    expect(m.setAway.mutateAsync).not.toHaveBeenCalled();
    expect(m.toast.success).not.toHaveBeenCalled();
  });

  it('tells the agent when the status could not be changed', async () => {
    m.assignment = assignment();
    m.setAway.mutateAsync.mockRejectedValueOnce(new Error('offline'));
    render(<DeskStatusMenu />);

    openMenu();
    fireEvent.click(screen.getByTestId('desk-status-away'));

    await waitFor(() => expect(m.toast.error).toHaveBeenCalledWith(ta.awayError));
    expect(m.toast.success).not.toHaveBeenCalled();
  });

  it('disables both statuses while a change is being saved', () => {
    m.assignment = assignment();
    m.setAway.isPending = true;
    render(<DeskStatusMenu />);

    openMenu();
    expect(screen.getByTestId('desk-status-available')).toHaveAttribute('aria-disabled', 'true');
    expect(screen.getByTestId('desk-status-away')).toHaveAttribute('aria-disabled', 'true');
  });

  it('adds a phone in the softphone’s colour while calls ring this browser, and Take calls below the statuses', () => {
    m.assignment = assignment();
    m.takeCalls = takeCalls({ on: true, status: 'connected' });
    render(<DeskStatusMenu />);

    expect(trigger()).toHaveTextContent(`${ta.available}${tc.label}`);
    expect(trigger().querySelector('svg')).toHaveClass('tone-connected');

    openMenu();
    expect(screen.getByTestId('desk-status-available')).toBeInTheDocument();
    expect(screen.getByRole('separator')).toBeInTheDocument();
    expect(screen.getByTestId('take-calls-items')).toHaveTextContent('on');
  });

  it('shows the status without a phone while Take calls is off', () => {
    m.assignment = assignment();
    m.takeCalls = takeCalls({ on: false });
    render(<DeskStatusMenu />);

    expect(trigger()).toHaveTextContent(ta.available);
    expect(trigger()).not.toHaveTextContent(tc.label);
    expect(trigger().querySelector('svg')).toBeNull();
  });

  it('is only Take calls for an agent outside the rotation, with a grey phone while it is off', () => {
    m.takeCalls = takeCalls({ on: false, status: 'connected' });
    render(<DeskStatusMenu />);

    expect(trigger()).toHaveTextContent(tc.label);
    expect(trigger()).toHaveAttribute('title', tc.hint);
    expect(trigger().querySelector('svg')).toHaveClass('text-muted-foreground');
    expect(trigger().querySelector('svg')).not.toHaveClass('tone-connected');

    openMenu();
    expect(screen.queryByTestId('desk-status-available')).toBeNull();
    expect(screen.queryByTestId('desk-status-away')).toBeNull();
    expect(screen.queryByRole('separator')).toBeNull();
    expect(screen.getByTestId('take-calls-items')).toHaveTextContent('off');
  });

  it('colours the phone by the softphone’s state for an agent outside the rotation who takes calls', () => {
    m.assignment = assignment({ mode: 'off' });
    m.takeCalls = takeCalls({ on: true, status: 'failed' });
    render(<DeskStatusMenu />);

    expect(trigger()).toHaveTextContent(tc.label);
    expect(trigger().querySelector('svg')).toHaveClass('tone-failed');
    expect(trigger()).not.toHaveTextContent(ta.available);
  });
});
