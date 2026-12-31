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
  recordingLink: { data: undefined as { url: string } | undefined, isError: false },
  toastSuccess: vi.fn(),
  toastError: vi.fn(),
  companies: { data: { data: [] as Array<Record<string, string>> }, isLoading: false },
}));

vi.mock('sonner', () => ({ toast: { success: mocks.toastSuccess, error: mocks.toastError } }));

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
  useVoipCallRecordingLink: () => mocks.recordingLink,
}));
vi.mock('@/components/objects/person/use-person-data', () => ({
  usePeople: () => ({ data: { data: [{ id: 'per_1', displayName: 'Ada Lovelace' }] }, isLoading: false }),
}));
vi.mock('@/components/objects/company/use-company-data', () => ({
  useCompanies: () => mocks.companies,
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
  mocks.toastSuccess.mockReset();
  mocks.toastError.mockReset();
  mocks.recordingLink = { data: { url: 'https://api.example/rec' }, isError: false };
  mocks.companies = { data: { data: [{ id: 'com_1', displayName: 'Acme', industry: 'Tools' }] }, isLoading: false };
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

const texts = en.weldmeet.weldcall.callHistory;

describe('CallHistoryList dialogs', () => {
  it('links the call to a company, then confirms and closes', async () => {
    mocks.link.mockImplementation((_input, options: { onSuccess: () => void }) => options.onSuccess());
    const user = await openMenu();
    await user.click(screen.getByRole('menuitem', { name: actions.linkToCrm }));
    await user.click(screen.getByRole('tab', { name: texts.linkDialog.company }));
    await user.type(screen.getByPlaceholderText(texts.linkDialog.searchCompanies), 'ac');
    await user.click(screen.getByText('Acme'));
    expect(mocks.link).toHaveBeenCalledWith({ callId: 'call_1', customerId: 'com_1' }, expect.anything());
    expect(mocks.toastSuccess).toHaveBeenCalledWith(texts.linkDialog.linked);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('keeps the link dialog open when linking fails, and closes it with Escape', async () => {
    mocks.link.mockImplementation((_input, options: { onError: () => void }) => options.onError());
    const user = await openMenu();
    await user.click(screen.getByRole('menuitem', { name: actions.linkToCrm }));
    await user.type(screen.getByPlaceholderText(texts.linkDialog.searchPeople), 'ada');
    await user.click(screen.getByText('Ada Lovelace'));
    expect(mocks.toastError).toHaveBeenCalledWith(texts.linkDialog.failed);
    expect(screen.getByRole('dialog')).toBeTruthy();
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('plays the URL on the row for an older recording', async () => {
    mocks.recordingLink = { data: undefined, isError: false };
    const user = await openMenu({ ...call, direction: 'outbound', recordingStorageUrl: 'https://recordings.example/rec.mp3' });
    await user.click(screen.getByRole('menuitem', { name: actions.playRecording }));
    expect(document.querySelector('audio')?.getAttribute('src')).toBe('https://recordings.example/rec.mp3');
    expect(screen.getByRole('dialog').textContent).toContain(call.toNumber);
  });

  it('shows the recording loading, and closes on Escape', async () => {
    mocks.recordingLink = { data: undefined, isError: false };
    const user = await openMenu();
    await user.click(screen.getByRole('menuitem', { name: actions.playRecording }));
    expect(screen.getByRole('status')).toBeTruthy();
    expect(document.querySelector('audio')).toBeNull();
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('says when the recording cannot be loaded', async () => {
    mocks.recordingLink = { data: undefined, isError: true };
    const user = await openMenu();
    await user.click(screen.getByRole('menuitem', { name: actions.playRecording }));
    expect(screen.getByText(texts.recordingDialog.failed)).toBeTruthy();
  });

  it('toasts the result of a delete', async () => {
    const user = await openMenu();
    await user.click(screen.getByRole('menuitem', { name: actions.delete }));
    await user.click(screen.getByRole('button', { name: actions.delete }));
    await waitFor(() => expect(mocks.toastSuccess).toHaveBeenCalledWith(en.weldmeet.weldcall.callDetail.callDeleted));
  });

  it('toasts why a delete failed, with a fallback', async () => {
    mocks.remove.mockRejectedValueOnce(new Error('Call not found')).mockRejectedValueOnce('nope');
    for (const message of ['Call not found', en.weldcall.errors.deleteFailed]) {
      const user = await openMenu();
      await user.click(screen.getByRole('menuitem', { name: actions.delete }));
      await user.click(screen.getByRole('button', { name: actions.delete }));
      await waitFor(() => expect(mocks.toastError).toHaveBeenCalledWith(message));
      cleanup();
    }
  });

  it('leaves a call alone when the delete is cancelled', async () => {
    const user = await openMenu();
    await user.click(screen.getByRole('menuitem', { name: actions.delete }));
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(mocks.remove).not.toHaveBeenCalled();
  });
});
