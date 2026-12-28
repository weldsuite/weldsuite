import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { toast } from 'sonner';
import { en } from '@weldsuite/i18n/locales/en';
import type { DriveItemSharing, DriveSharePerson } from '@weldsuite/core-api-client/schemas/drive-shares';
import type { DriveFolder, UnifiedFile } from '@/lib/api/domains/welddrive';
import { ShareDialog, type DriveShareTarget, type ShareDownload } from './share-dialog';

type Callbacks = { onSuccess?: () => void; onError?: () => void };

const state = vi.hoisted(() => ({
  sharing: undefined as unknown,
  isLoading: false,
  isError: false,
  linkable: false,
  /** Whether the next changes are refused. */
  refuse: false,
  /** People the server refuses to add. */
  refusedPeople: [] as string[],
  asked: [] as unknown[],
  share: vi.fn(),
  unshare: vi.fn(),
  access: vi.fn(),
  refetch: vi.fn(),
}));

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock('@/lib/auth', () => ({ useUser: () => ({ user: { id: 'me' } }) }));
vi.mock('@/lib/i18n/provider', async () => {
  const { en: english } = await import('@weldsuite/i18n/locales/en');
  const { interpolate } = await import('@weldsuite/i18n/provider');
  return { useI18n: () => ({ t: english, language: 'en', format: interpolate }) };
});
vi.mock('@/components/member-avatar', () => ({ MemberAvatar: () => <span data-testid="avatar" /> }));
vi.mock('./public-link-section', () => ({ PublicLinkSection: ({ fileId }: { fileId: string }) => <p>Public link of {fileId}</p> }));
vi.mock('@/hooks/queries/use-settings-queries', () => ({
  useWorkspaceMemberDirectory: () => ({
    data: {
      data: [
        { userId: 'me', name: 'Mia Me', email: 'mia@example.com', status: 'active' },
        { userId: 'ada', name: 'Ada Byron', email: 'ada@example.com', status: 'active' },
        { userId: 'bob', name: 'Bob Stone', email: 'bob@example.com', status: 'active' },
        { userId: 'eve', name: null, email: 'eve@example.com', status: 'active' },
      ],
    },
  }),
}));
vi.mock('@/hooks/queries/use-drive-queries', () => {
  const change = (fn: (vars: unknown) => void) => ({
    isPending: false,
    mutate: (vars: unknown, { onSuccess, onError }: Callbacks = {}) => {
      fn(vars);
      if (state.refuse) onError?.();
      else onSuccess?.();
    },
    mutateAsync: async (vars: { userId: string }) => {
      fn(vars);
      if (state.refusedPeople.includes(vars.userId)) throw new Error('refused');
    },
  });
  return {
    useDriveItemSharing: (item: unknown) => {
      state.asked.push(item);
      return { data: item ? state.sharing : undefined, isLoading: state.isLoading, isError: state.isError, refetch: state.refetch };
    },
    useDrivePublicLink: (fileId: string | null) => ({ data: fileId ? { linkable: state.linkable } : undefined }),
    useShareDriveItem: () => change(state.share),
    useUnshareDriveItem: () => change(state.unshare),
    useSetDriveGeneralAccess: () => change(state.access),
  };
});

const ts = en.welddrive.share;
const toasts = en.welddrive.toasts;
const person = (userId: string, name: string | null): DriveSharePerson => ({ userId, name, email: `${userId}@example.com`, picture: null });

function sharing(overrides: Partial<DriveItemSharing> = {}): DriveItemSharing {
  return {
    owner: person('me', 'Mia Me'),
    shares: [{ ...person('ada', 'Ada Byron'), role: 'viewer' }],
    inherited: [],
    generalAccess: 'restricted',
    effectiveGeneralAccess: 'restricted',
    accessRole: 'owner',
    ...overrides,
  } as DriveItemSharing;
}

const DOC: DriveShareTarget = { kind: 'item', fileId: 'fil_1', name: 'Plan', link: 'https://app.test/welddocs/1' };
const onOpenChange = vi.fn();

function open(target: DriveShareTarget | null = DOC, downloads?: ShareDownload[]) {
  const view = render(<ShareDialog target={target} onOpenChange={onOpenChange} downloads={downloads} />);
  return { ...view, user: userEvent.setup() };
}

const dialog = () => within(screen.getByRole('dialog'));
const button = (name: string) => dialog().getByRole('button', { name });

beforeAll(() => {
  // jsdom has no pointer capture, which the select asks for.
  Element.prototype.hasPointerCapture = () => false;
  Element.prototype.releasePointerCapture = () => {};
});

beforeEach(() => {
  vi.clearAllMocks();
  Object.assign(state, { sharing: sharing(), isLoading: false, isError: false, linkable: false, refuse: false, refusedPeople: [], asked: [] });
});

/** Types in the people field and takes the match. */
async function add(user: ReturnType<typeof userEvent.setup>, text: string, name: RegExp) {
  await user.type(dialog().getByRole('combobox', { name: ts.addPeople }), text);
  await screen.findByRole('option', { name });
  await user.keyboard('{Enter}');
}

/** Picks `option` in the select named `select`. */
async function choose(user: ReturnType<typeof userEvent.setup>, select: string, option: RegExp | string) {
  await user.click(dialog().getByRole('combobox', { name: select }));
  await user.click(await screen.findByRole('option', { name: option }));
}

describe('what the share dialog shares', () => {
  it('shows who has access, with the general access and the link', () => {
    open();
    expect(dialog().getByRole('heading', { name: 'Share “Plan”' })).toBeInTheDocument();
    expect(dialog().getByText('Ada Byron')).toBeInTheDocument();
    expect(dialog().getByText(ts.youSuffix)).toBeInTheDocument();
    expect(dialog().getByRole('combobox', { name: ts.generalAccess })).toHaveTextContent(ts.generalAccessOptions.restricted);
    expect(button(ts.copyLink)).toBeInTheDocument();
    expect(dialog().queryByRole('button', { name: ts.export })).not.toBeInTheDocument();
    expect(state.asked.at(-1)).toEqual({ kind: 'file', id: 'fil_1' });
  });

  it('names a folder as one', () => {
    open({ kind: 'folder', folder: { id: 'fld_1', name: 'Finance' } as DriveFolder });
    expect(dialog().getByRole('heading', { name: 'Share “Finance”' })).toBeInTheDocument();
    expect(dialog().getByText(ts.descriptionFolder)).toBeInTheDocument();
    expect(state.asked.at(-1)).toEqual({ kind: 'folder', id: 'fld_1' });
  });

  it('leaves a file of another module to that module, and still copies its link', () => {
    open({ kind: 'item', fileId: 'fil_2', name: 'Budget', link: 'https://app.test/x', recordFile: true, description: 'Share this sheet.' });
    expect(dialog().getByText(ts.moduleFile)).toBeInTheDocument();
    expect(dialog().getByText('Share this sheet.')).toBeInTheDocument();
    expect(button(ts.copyLink)).toBeInTheDocument();
    expect(state.asked.at(-1)).toBeNull();
  });

  it('takes a file from the drive', () => {
    const file = { id: 'fil_3', name: 'a.pdf', source: 'drive', navigateTo: null, url: null } as UnifiedFile;
    open({ kind: 'file', file });
    expect(state.asked.at(-1)).toEqual({ kind: 'file', id: 'fil_3' });
  });

  it('says so while it loads and when that fails', async () => {
    Object.assign(state, { sharing: undefined, isLoading: true });
    const { rerender } = open();
    expect(dialog().queryByText(ts.peopleWithAccess)).not.toBeInTheDocument();
    Object.assign(state, { isLoading: false, isError: true });
    rerender(<ShareDialog target={{ ...DOC }} onOpenChange={onOpenChange} />);
    expect(dialog().getByText(ts.loadFailed)).toBeInTheDocument();
    await userEvent.click(button('Try again'));
    expect(state.refetch).toHaveBeenCalledTimes(1);
  });

  it('is closed without a target', () => {
    open(null);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });
});

describe('changing access', () => {
  it('changes a role, and says when that was refused', async () => {
    const { user } = open();
    await choose(user, 'Ada Byron', ts.roles.editor);
    expect(state.share).toHaveBeenCalledWith({ item: { kind: 'file', id: 'fil_1' }, userId: 'ada', role: 'editor' });
    expect(toast.success).toHaveBeenCalledWith(toasts.accessUpdated);
    state.refuse = true;
    await choose(user, 'Ada Byron', ts.roles.editor);
    expect(toast.error).toHaveBeenCalledWith(toasts.failedToUpdateAccess);
  });

  it('takes access away', async () => {
    const { user } = open();
    await choose(user, 'Ada Byron', ts.removeAccess);
    expect(state.unshare).toHaveBeenCalledWith({ item: { kind: 'file', id: 'fil_1' }, userId: 'ada' });
    expect(toast.success).toHaveBeenCalledWith(toasts.accessRemoved.replace('{name}', 'Ada Byron'));
    expect(onOpenChange).not.toHaveBeenCalled();
    state.refuse = true;
    await choose(user, 'Ada Byron', ts.removeAccess);
    expect(toast.error).toHaveBeenCalledWith(toasts.failedToUpdateAccess);
  });

  it('lets a viewer leave, and change nothing else', async () => {
    state.sharing = sharing({
      owner: person('ada', 'Ada Byron'),
      shares: [{ ...person('me', 'Mia Me'), role: 'viewer' }] as DriveItemSharing['shares'],
      accessRole: 'viewer',
      generalAccess: 'workspace_edit',
      effectiveGeneralAccess: 'workspace_view',
    });
    const { user } = open();
    expect(dialog().queryByRole('combobox', { name: ts.addPeople })).not.toBeInTheDocument();
    expect(dialog().getByRole('combobox', { name: ts.generalAccess })).toBeDisabled();
    expect(dialog().getByText(ts.restrictedByFolder)).toBeInTheDocument();
    await choose(user, 'Mia Me', ts.leave);
    expect(toast.success).toHaveBeenCalledWith(toasts.leftSharedItem);
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it('opens it to the whole workspace', async () => {
    const { user } = open();
    await choose(user, ts.generalAccess, ts.generalAccessOptions.restricted);
    expect(state.access).not.toHaveBeenCalled();
    await choose(user, ts.generalAccess, ts.roles.viewer);
    expect(state.access).toHaveBeenCalledWith({ item: { kind: 'file', id: 'fil_1' }, generalAccess: 'workspace_view' });
    expect(toast.success).toHaveBeenCalledWith(toasts.accessUpdated);
    state.refuse = true;
    await choose(user, ts.generalAccess, ts.roles.editor);
    expect(toast.error).toHaveBeenCalledWith(toasts.failedToUpdateAccess);
  });
});

describe('adding people', () => {
  it('offers teammates who have no access yet', async () => {
    const { user } = open();
    await user.click(dialog().getByRole('combobox', { name: ts.addPeople }));
    const names = (await screen.findAllByRole('option')).map((o) => o.textContent);
    expect(names).toEqual(['Bob Stonebob@example.com', 'eve@example.com']);
  });

  it('adds them with a role and a message', async () => {
    const { user } = open();
    await add(user, 'bob', /Bob Stone/);
    // The second view, with the first person in it.
    expect(dialog().getByText('Bob Stone')).toBeInTheDocument();
    await add(user, 'eve', /eve@/);
    await choose(user, ts.roleLabel, new RegExp(ts.roles.editor));
    await user.type(dialog().getByRole('textbox', { name: ts.message }), ' Have a look ');
    await user.click(button(ts.shareButton));
    const item = { kind: 'file', id: 'fil_1' };
    expect(state.share.mock.calls.map(([vars]) => vars)).toEqual([
      { item, userId: 'bob', role: 'editor', notify: true, message: 'Have a look' },
      { item, userId: 'eve', role: 'editor', notify: true, message: 'Have a look' },
    ]);
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith(toasts.sharedWith.replace('{name}', 'Bob Stone, eve@example.com')));
    expect(dialog().getByText(ts.peopleWithAccess)).toBeInTheDocument();
  });

  it('tells nobody when that is off, and keeps who was refused', async () => {
    state.refusedPeople = ['eve'];
    const { user } = open();
    await add(user, 'bob', /Bob Stone/);
    await add(user, 'eve', /eve@/);
    await user.click(dialog().getByRole('checkbox', { name: ts.notifyPeople }));
    expect(dialog().queryByRole('textbox', { name: ts.message })).not.toBeInTheDocument();
    await user.click(button(ts.shareButton));
    expect(state.share.mock.calls[0]![0]).toMatchObject({ userId: 'bob', role: 'viewer', notify: false, message: undefined });
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(toasts.failedToShare));
    expect(dialog().getByText('eve@example.com')).toBeInTheDocument();
    expect(dialog().queryByText('Bob Stone')).not.toBeInTheDocument();
  });

  it('goes back without adding anyone', async () => {
    const { user } = open();
    await add(user, 'bob', /Bob Stone/);
    await user.click(button(en.common.actions.back));
    expect(dialog().getByText(ts.peopleWithAccess)).toBeInTheDocument();
    expect(state.share).not.toHaveBeenCalled();
  });

  it('closes the list, not the dialog, with Escape', async () => {
    const { user } = open();
    await user.type(dialog().getByRole('combobox', { name: ts.addPeople }), 'zzz');
    expect(await screen.findByText(ts.noTeammates)).toBeInTheDocument();
    await user.keyboard('{Escape}');
    expect(onOpenChange).not.toHaveBeenCalled();
  });
});

describe('the other views', () => {
  it('exports, and invites from there', async () => {
    const onSelect = vi.fn();
    const { user } = open(DOC, [{ label: 'PDF (.pdf)', icon: null, onSelect }]);
    await user.click(button(ts.export));
    expect(dialog().getByText(ts.linkAudience.restricted)).toBeInTheDocument();
    await user.click(button(ts.invitePeople));
    expect(dialog().getByRole('combobox', { name: ts.roleLabel })).toBeInTheDocument();
    await user.click(button(en.common.actions.back));
    await user.click(button('PDF (.pdf)'));
    expect(onSelect).toHaveBeenCalled();
    expect(onOpenChange).toHaveBeenCalledWith(false);
    await user.click(button(en.common.actions.back));
    expect(dialog().getByText(ts.peopleWithAccess)).toBeInTheDocument();
  });

  it('opens the public link, for a file that may have one', async () => {
    state.linkable = true;
    const { user, rerender } = open();
    await user.click(button(en.welddrive.publicLink.title));
    expect(dialog().getByText('Public link of fil_1')).toBeInTheDocument();
    // The next thing shared starts on the first view.
    rerender(<ShareDialog target={{ ...DOC, fileId: 'fil_9' }} onOpenChange={onOpenChange} />);
    expect(dialog().getByText(ts.peopleWithAccess)).toBeInTheDocument();
    await user.click(button(en.welddrive.publicLink.title));
    await user.click(button(en.common.actions.back));
    await user.click(button(ts.done));
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });
});
