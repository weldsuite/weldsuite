import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactNode } from 'react';
import { en } from '@weldsuite/i18n/locales/en';
import type { VoipCall } from '@/lib/api/domains/call-intelligence';

const mocks = vi.hoisted(() => ({
  can: vi.fn((_permission: string) => true),
  remove: vi.fn(),
  link: vi.fn(),
}));

vi.mock('@weldsuite/permissions/react', () => ({ usePermissions: () => ({ can: mocks.can }) }));
vi.mock('@/lib/router', () => ({
  useRouter: () => ({ push: vi.fn() }),
  Link: ({ children }: { children: ReactNode }) => <span>{children}</span>,
}));
vi.mock('@/contexts/call-context', () => ({ useCall: () => ({ setIsDialerOpen: vi.fn() }) }));
vi.mock('@/lib/edition', () => ({ isModuleOffered: () => true }));
vi.mock('@/components/entity-list', () => ({
  EntityList: ({ items, renderRow }: { items: VoipCall[]; renderRow: (item: VoipCall) => ReactNode }) => (
    <div>{items.map(renderRow)}</div>
  ),
}));
vi.mock('@/hooks/queries/use-voip-calls-queries', () => ({
  useDeleteVoipCall: () => ({ mutateAsync: mocks.remove }),
  useLinkVoipCall: () => ({ mutate: mocks.link, isPending: false }),
  useVoipCallRecordingLink: () => ({ data: { url: 'https://api.example/rec' }, isError: false }),
}));
vi.mock('@/components/objects/person/use-person-data', () => ({
  usePeople: () => ({ data: { data: [{ id: 'per_1', displayName: 'Ada Lovelace' }] }, isLoading: false }),
}));
vi.mock('@/components/objects/company/use-company-data', () => ({
  useCompanies: () => ({ data: { data: [] }, isLoading: false }),
}));

import { CallHistoryList } from './call-history-list';

const call: VoipCall = {
  id: 'call_1',
  workspaceId: 'ws_1',
  userId: 'user_1',
  provider: 'didww',
  direction: 'inbound',
  status: 'completed',
  fromNumber: '+31201234567',
  toNumber: '+31207654321',
  initiatedAt: '2026-12-01T10:00:00.000Z',
  recordingStorageKey: 'workspaces/ws_1/call-recordings/call_1.mp3',
  createdAt: '2026-12-01T10:00:00.000Z',
  updatedAt: '2026-12-01T10:01:00.000Z',
};

const actions = en.weldmeet.weldcall.callHistory.actions;

async function openMenu(row: VoipCall = call) {
  const user = userEvent.setup();
  const view = render(<CallHistoryList calls={[row]} voipConfigured />);
  const trigger = view.container.querySelector<HTMLButtonElement>('button[aria-haspopup="menu"]');
  if (!trigger) throw new Error('The row has no menu');
  await user.click(trigger);
  return user;
}

beforeEach(() => {
  mocks.can.mockReset().mockReturnValue(true);
  mocks.remove.mockReset().mockResolvedValue({});
  mocks.link.mockReset();
});

afterEach(cleanup);

describe('CallHistoryList row menu', () => {
  it('deletes the call only after confirming', async () => {
    const user = await openMenu();
    await user.click(screen.getByRole('menuitem', { name: actions.delete }));
    expect(mocks.remove).not.toHaveBeenCalled();
    expect(screen.getByText(en.weldmeet.weldcall.callDetail.deleteCallDescription)).toBeTruthy();
    await user.click(screen.getByRole('button', { name: actions.delete }));
    await waitFor(() => expect(mocks.remove).toHaveBeenCalledWith('call_1'));
  });

  it('plays the recording', async () => {
    const user = await openMenu();
    await user.click(screen.getByRole('menuitem', { name: actions.playRecording }));
    expect(document.querySelector('audio')?.getAttribute('src')).toBe('https://api.example/rec');
  });

  it('links the call to a person', async () => {
    const user = await openMenu();
    await user.click(screen.getByRole('menuitem', { name: actions.linkToCrm }));
    await user.click(screen.getByText('Ada Lovelace'));
    expect(mocks.link).toHaveBeenCalledWith({ callId: 'call_1', contactId: 'per_1' }, expect.anything());
  });

  it('offers no playback for a call that was never recorded to a file', async () => {
    await openMenu({ ...call, recordingStorageKey: undefined, isRecorded: true });
    expect(screen.queryByRole('menuitem', { name: actions.playRecording })).toBeNull();
  });

  it('offers neither linking nor deleting without the permission', async () => {
    mocks.can.mockReturnValue(false);
    await openMenu();
    expect(screen.queryByRole('menuitem', { name: actions.linkToCrm })).toBeNull();
    expect(screen.queryByRole('menuitem', { name: actions.delete })).toBeNull();
  });
});
