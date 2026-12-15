import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { MailSignatureRow } from '@weldsuite/app-api-client/domains/mail-signatures';
import { en } from '@weldsuite/i18n/locales/en';

const state = vi.hoisted(() => ({
  create: vi.fn(),
  update: vi.fn(),
  uploadFile: vi.fn(),
  toast: { success: vi.fn(), error: vi.fn() },
}));

vi.mock('@/hooks/queries/use-mail-queries', () => ({
  useCreateMailSignature: () => ({ mutateAsync: state.create, isPending: false }),
  useUpdateMailSignature: () => ({ mutateAsync: state.update, isPending: false }),
}));
vi.mock('@/hooks/queries/use-team-queries', () => ({
  useAllTeamMembers: () => ({
    data: [
      { userId: 'user_ann', name: 'Ann Smit', email: 'ann@acme.nl' },
      { userId: 'user_bo', name: 'Bo de Vries', email: 'bo@acme.nl' },
    ],
  }),
}));
vi.mock('@/hooks/use-file-upload', () => ({
  useFileUpload: () => ({ uploadFile: state.uploadFile, isUploading: false }),
}));
vi.mock('sonner', () => ({ toast: state.toast }));

import { installPointerPolyfills, renderWithProviders } from '@/app/weldbooks/banking/feeds/test-support';
import { SignatureEditorDialog, parseTags } from './signature-editor-dialog';

const ts = en.settings.weldmail.signatures;

const COMPANY: MailSignatureRow = {
  id: 'msig_1',
  name: 'Sales',
  content: '<b>Sales team</b>',
  isDefault: true,
  accountIds: null,
  userIds: null,
  type: 'company',
  includeInReplies: true,
  includeInForwards: true,
  position: 'above',
  tags: ['sales'],
  metadata: null,
  createdAt: '2026-12-01T10:00:00.000Z',
  updatedAt: '2026-12-01T10:00:00.000Z',
  deletedAt: null,
};

function openDialog(signature: MailSignatureRow | null = null) {
  const onOpenChange = vi.fn();
  renderWithProviders(
    <SignatureEditorDialog
      open
      onOpenChange={onOpenChange}
      signature={signature}
      accounts={[{ id: 'macc_1', email: 'sales@acme.nl' }]}
      canManageShared
    />,
  );
  return onOpenChange;
}

/** Writes signature HTML into the editor once the dialog has loaded it. */
async function writeContent(html: string) {
  const editor = await screen.findByTestId('signature-content-editor');
  // The dialog writes the stored content on the next tick; write after it.
  await act(() => new Promise((resolve) => setTimeout(resolve, 10)));
  editor.innerHTML = html;
}

beforeAll(installPointerPolyfills);

beforeEach(() => {
  state.create.mockReset();
  state.create.mockResolvedValue({ data: { id: 'msig_2' } });
  state.update.mockReset();
  state.update.mockResolvedValue({ data: COMPANY });
  state.uploadFile.mockReset();
  state.toast.success.mockReset();
  state.toast.error.mockReset();
});

describe('parseTags', () => {
  it('splits on commas, trims and drops empties and repeats', () => {
    expect(parseTags(' sales, Dutch ,, sales')).toEqual(['sales', 'Dutch']);
    expect(parseTags('')).toEqual([]);
  });
});

describe('WeldMail signature dialog', () => {
  it('saves position and tags with a new personal signature', async () => {
    const user = userEvent.setup();
    openDialog();
    await user.type(screen.getByTestId('signature-name-input'), 'Work');
    await writeContent('<b>Jo Smith</b>');
    await user.click(screen.getByLabelText(ts.positionBelow));
    await user.type(screen.getByTestId('signature-tags-input'), 'sales, nl');
    await user.click(screen.getByTestId('signature-save-btn'));

    await waitFor(() => expect(state.create).toHaveBeenCalledTimes(1));
    expect(state.create.mock.calls[0][0]).toMatchObject({
      name: 'Work',
      type: 'personal',
      position: 'below',
      tags: ['sales', 'nl'],
    });
    expect(state.create.mock.calls[0][0]).not.toHaveProperty('userIds');
  });

  it('asks for people before saving one shared with specific people', async () => {
    const user = userEvent.setup();
    openDialog();
    await user.type(screen.getByTestId('signature-name-input'), 'Support');
    await writeContent('Support desk');
    await user.click(screen.getByLabelText(ts.visibilityPeople));
    await user.click(screen.getByTestId('signature-save-btn'));

    expect(await screen.findByRole('alert')).toHaveTextContent(ts.messages.peopleRequired);
    expect(state.create).not.toHaveBeenCalled();

    await user.click(screen.getByRole('combobox', { name: ts.people }));
    await user.click(await screen.findByText('Bo de Vries'));
    await user.keyboard('{Escape}');
    await user.click(screen.getByTestId('signature-save-btn'));

    await waitFor(() => expect(state.create).toHaveBeenCalledTimes(1));
    expect(state.create.mock.calls[0][0]).toMatchObject({ type: 'department', userIds: ['user_bo'] });
  });

  it('uploads embedded images and saves the hosted URL instead', async () => {
    const user = userEvent.setup();
    state.uploadFile.mockResolvedValue({ url: 'https://storage.test/logo.png' });
    openDialog();
    await user.type(screen.getByTestId('signature-name-input'), 'Logo');
    await writeContent('<p>Jo</p><img src="data:image/png;base64,iVBORw0KGgo=">');
    await user.click(screen.getByTestId('signature-save-btn'));

    await waitFor(() => expect(state.create).toHaveBeenCalledTimes(1));
    expect(state.uploadFile).toHaveBeenCalledTimes(1);
    const content = state.create.mock.calls[0][0].content as string;
    expect(content).toContain('src="https://storage.test/logo.png"');
    expect(content).not.toContain('data:image');
  });

  it('keeps a company signature shared with everyone when editing it', async () => {
    const user = userEvent.setup();
    openDialog(COMPANY);
    expect(await screen.findByDisplayValue('sales')).toBeInTheDocument();
    await user.click(screen.getByTestId('signature-save-btn'));

    await waitFor(() => expect(state.update).toHaveBeenCalledTimes(1));
    expect(state.update.mock.calls[0][0]).toMatchObject({ id: 'msig_1', type: 'company', position: 'above', tags: ['sales'] });
  });
});
