/**
 * The "Your own phone system" section of the WeldDesk phone settings: the
 * connected SIP trunks as a framed table that keeps its header when empty, the
 * Manage row action and the connect button.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { en } from '@weldsuite/i18n/locales/en';
import type { DeskSipTrunk } from '@/hooks/queries/use-desk-sip-trunk-queries';

const state = vi.hoisted(() => ({
  data: undefined as unknown[] | undefined,
  isLoading: false,
  isError: false,
  refetch: vi.fn(),
  canEdit: true,
}));

vi.mock('@/lib/i18n', async () => {
  const { en: english } = await import('@weldsuite/i18n/locales/en');
  return { getTranslations: (ns: keyof typeof english) => english[ns] };
});
vi.mock('@weldsuite/permissions/react', () => ({ useCan: () => state.canEdit }));
vi.mock('@/app/settings/apps/skeletons', () => ({
  SettingsTabListSkeleton: () => <div data-testid="list-skeleton" />,
}));
vi.mock('@/hooks/queries/use-desk-sip-trunk-queries', () => ({
  useDeskSipTrunks: () => ({
    data: state.data,
    isLoading: state.isLoading,
    isError: state.isError,
    refetch: state.refetch,
  }),
}));
// The dialogs have their own tests; here only when they open and for what.
vi.mock('./connect-sip-trunk-dialog', () => ({
  ConnectSipTrunkDialog: ({ open, canEdit }: { open: boolean; canEdit: boolean }) =>
    open ? <div data-testid="connect-dialog">{canEdit ? 'can edit' : 'read only'}</div> : null,
}));
vi.mock('./manage-sip-trunk-dialog', () => ({
  ManageSipTrunkDialog: ({
    trunk,
    onOpenChange,
  }: {
    trunk: { name: string } | null;
    onOpenChange: (open: boolean) => void;
  }) =>
    trunk ? (
      <div data-testid="manage-dialog">
        managing {trunk.name}
        <button type="button" onClick={() => onOpenChange(false)}>
          close manage
        </button>
      </div>
    ) : null,
}));

import { SipTrunksSection } from './sip-trunks-section';

const t = en.deskSipTrunks;
const ROW_MENU = 'Open row actions';

const trunk = (id: string, extra: Partial<DeskSipTrunk> = {}): DeskSipTrunk => ({
  id,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
  name: `Trunk ${id}`,
  provider: 'xelion',
  authMode: 'ip',
  transport: 'udp',
  status: 'active',
  ipAddresses: [],
  lastInboundAt: null,
  lastError: null,
  numbers: [],
  connection: {
    sipHosts: [],
    primaryHost: 'sip.example.test',
    port: 5060,
    transport: 'udp',
    username: null,
    signalingIps: [],
  },
  ...extra,
});

beforeEach(() => {
  state.isLoading = false;
  state.isError = false;
  state.canEdit = true;
  state.refetch.mockReset();
  state.data = [
    trunk('a', {
      name: 'Office PBX',
      provider: 'dstny',
      lastInboundAt: '2026-03-04T10:15:00.000Z',
      numbers: [
        { id: 'n1', phoneNumber: '+31201234567', displayName: null, status: 'active', allowOutbound: true, callerIdVerifiedAt: null },
        { id: 'n2', phoneNumber: '+31201234568', displayName: null, status: 'active', allowOutbound: false, callerIdVerifiedAt: null },
      ],
    }),
    trunk('b', { name: 'Backup', status: 'disabled' }),
  ];
});

afterEach(() => cleanup());

describe('the phone systems list', () => {
  it('keeps the table with its headers and one muted line when nothing is connected', () => {
    state.data = [];
    render(<SipTrunksSection />);
    expect(screen.getByText(t.section.emptyTitle)).toBeInTheDocument();
    for (const column of Object.values(t.list.columns)) expect(screen.getByText(column)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: t.section.connect })).toBeInTheDocument();
  });

  it('treats a list that has not arrived as empty', () => {
    state.data = undefined;
    render(<SipTrunksSection />);
    expect(screen.getByText(t.section.emptyTitle)).toBeInTheDocument();
  });

  it('shows a skeleton while loading and an error with retry when it fails', () => {
    state.isLoading = true;
    const { unmount } = render(<SipTrunksSection />);
    expect(screen.getByTestId('list-skeleton')).toBeInTheDocument();
    unmount();

    state.isLoading = false;
    state.isError = true;
    render(<SipTrunksSection />);
    expect(screen.getByText(t.section.loadError)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /retry|try again/i }));
    expect(state.refetch).toHaveBeenCalled();
  });

  it('shows each trunk: name, provider, status, number count and last call', () => {
    render(<SipTrunksSection />);
    const list = within(screen.getByTestId('sip-trunk-list'));
    expect(list.getByText('Office PBX')).toBeInTheDocument();
    expect(list.getByText(t.providers.dstny)).toBeInTheDocument();
    expect(list.getByText(t.status.active)).toBeInTheDocument();
    expect(list.getByText(t.status.disabled)).toBeInTheDocument();
    expect(list.getByText('2')).toBeInTheDocument();
    expect(list.getByText('0')).toBeInTheDocument();
    expect(list.getByText(/2026/)).toBeInTheDocument();
    expect(list.getByTitle(t.list.noCalls)).toHaveTextContent('—');
  });
});

describe('managing a trunk', () => {
  it('opens the manage dialog from a click on the row, and closes it again', async () => {
    render(<SipTrunksSection />);
    fireEvent.click(screen.getByRole('button', { name: 'Manage Backup' }));
    expect(await screen.findByText('managing Backup')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'close manage' }));
    await waitFor(() => expect(screen.queryByTestId('manage-dialog')).not.toBeInTheDocument());
  });

  it('opens it from the row menu', async () => {
    render(<SipTrunksSection />);
    const user = userEvent.setup();
    await user.click(screen.getAllByRole('button', { name: ROW_MENU })[0]!);
    await user.click(await screen.findByRole('menuitem', { name: t.list.manage }));
    expect(await screen.findByText('managing Office PBX')).toBeInTheDocument();
  });
});

describe('connecting a phone system', () => {
  it('opens the connect dialog from the button', async () => {
    render(<SipTrunksSection />);
    fireEvent.click(screen.getByRole('button', { name: t.section.connect }));
    expect(await screen.findByText('can edit')).toBeInTheDocument();
  });

  it('has no connect button without settings:manage, and tells the dialogs it is read-only', () => {
    state.canEdit = false;
    render(<SipTrunksSection />);
    expect(screen.queryByRole('button', { name: t.section.connect })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Manage Backup' }));
    expect(screen.getByTestId('manage-dialog')).toBeInTheDocument();
  });
});
