import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { DriveItemSharing } from '@weldsuite/core-api-client/schemas/drive-shares';

const mocks = vi.hoisted(() => ({
  sharing: null as unknown,
  members: [] as object[],
  channel: { id: 'ch_1', type: 'public', name: 'support' } as object,
  share: vi.fn(),
}));
vi.mock('@/lib/auth', () => ({ useUser: () => ({ user: { id: 'usr_me' } }) }));
vi.mock('@/hooks/queries/use-drive-queries', () => ({
  useDriveItemSharing: () => ({ data: mocks.sharing }),
  useShareDriveItem: () => ({ mutateAsync: mocks.share }),
}));
vi.mock('@/hooks/queries/use-weldchat-queries', () => ({
  useChannel: () => ({ data: { data: mocks.channel } }),
  useChannelMembers: () => ({ data: { data: mocks.members } }),
}));

import type { WorkItem } from '@/components/weldagent/work/work-item';
import { WorkSharing } from './work-sharing';

const person = (userId: string) => ({ userId, name: userId, email: null, picture: null });
const sharedWith = (...ids: string[]): DriveItemSharing => ({
  owner: person('usr_me'),
  generalAccess: 'restricted',
  effectiveGeneralAccess: 'restricted',
  accessRole: 'owner',
  shares: ids.map((id) => ({ ...person(id), role: 'viewer', sharedBy: 'usr_me', createdAt: '2026-12-01T00:00:00Z' })),
  inherited: [],
});
const item: WorkItem = { status: 'ok', name: 'Tickets', updatedAt: null, updatedById: null, fileId: 'fil_1', canShare: true };
const show = (over: Partial<WorkItem> = {}) => render(<WorkSharing item={{ ...item, ...over }} channelId="ch_1" />);

describe('WorkSharing', () => {
  beforeEach(() => {
    mocks.sharing = sharedWith();
    mocks.members = [{ userId: 'usr_me' }, { userId: 'usr_ann' }, { userId: 'usr_bob' }, { userId: 'agt_1', memberType: 'agent' }];
    mocks.channel = { id: 'ch_1', type: 'public', name: 'support' };
    mocks.share.mockReset().mockResolvedValue({});
  });

  it('shares with the people of the channel who cannot open it, to view, and never with its agents', async () => {
    mocks.sharing = sharedWith('usr_ann');
    show();
    expect(screen.getByText('Not everyone here can open this yet')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Share with #support' }));
    await waitFor(() => expect(mocks.share).toHaveBeenCalledTimes(1));
    expect(mocks.share).toHaveBeenCalledWith({ item: { kind: 'file', id: 'fil_1' }, userId: 'usr_bob', role: 'viewer' });
  });

  it('says so when only you can open it, and when everyone can', () => {
    const { unmount } = show();
    expect(screen.getByText('Only you can open this')).toBeInTheDocument();
    unmount();
    mocks.sharing = { ...sharedWith(), effectiveGeneralAccess: 'workspace_view' };
    show();
    expect(screen.getByText('Everyone in #support can open this')).toBeInTheDocument();
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });

  it('names the person in a direct message', () => {
    mocks.channel = { id: 'ch_1', type: 'dm', otherMembers: [{ userId: 'usr_ann', name: 'Ann' }] };
    mocks.members = [{ userId: 'usr_me' }, { userId: 'usr_ann' }];
    show();
    expect(screen.getByRole('button', { name: 'Share with Ann' })).toBeInTheDocument();
  });

  it('is not there for someone who may not share, or for an item of a project', () => {
    expect(show({ canShare: false }).container).toBeEmptyDOMElement();
    expect(show({ fileId: null }).container).toBeEmptyDOMElement();
  });

  it('has nothing to share in a chat with an agent alone', () => {
    mocks.members = [{ userId: 'usr_me' }, { userId: 'agt_1', memberType: 'agent' }];
    expect(show().container).toBeEmptyDOMElement();
  });
});
