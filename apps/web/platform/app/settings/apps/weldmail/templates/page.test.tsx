import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { en } from '@weldsuite/i18n/locales/en';
import type { MailTemplateRow } from '@weldsuite/app-api-client/domains/mail-templates';

const state = vi.hoisted(() => ({
  templates: { data: undefined as unknown, isLoading: false, isError: false },
  create: vi.fn(),
  update: vi.fn(),
  remove: vi.fn(),
  denied: [] as string[],
  toast: { success: vi.fn(), error: vi.fn() },
}));

vi.mock('@/hooks/queries/use-mail-queries', () => ({
  useMailTemplates: () => state.templates,
  useCreateMailTemplate: () => ({ mutateAsync: state.create }),
  useUpdateMailTemplate: () => ({ mutateAsync: state.update }),
  useDeleteMailTemplate: () => ({ mutateAsync: state.remove, isPending: false }),
}));
vi.mock('@weldsuite/permissions/react', () => ({
  usePermissions: () => ({ can: (key: string) => !state.denied.includes(key) }),
}));
vi.mock('../signatures/use-signature-image-upload', () => ({
  SIGNATURE_IMAGE_ACCEPT: 'image/png',
  SignatureImageError: class extends Error {},
  useSignatureImageUpload: () => ({
    upload: vi.fn(),
    hostEmbeddedImages: (html: string) => Promise.resolve(html),
    isUploading: false,
  }),
}));
vi.mock('sonner', () => ({ toast: state.toast }));
vi.mock('../../skeletons', () => ({ SettingsTabListSkeleton: () => <div data-testid="skeleton" /> }));

import { installPointerPolyfills, renderWithProviders } from '@/app/weldbooks/banking/feeds/test-support';
import MailTemplatesSettingsPage from './page';

const ts = en.settings.weldmail.templates;
const common = en.common;
const ROW_MENU = 'Open row actions';

function template(over: Partial<MailTemplateRow> = {}): MailTemplateRow {
  return {
    id: 'tpl_1',
    name: 'Welcome',
    subject: 'Welcome {{first_name}}',
    htmlContent: '<p>Hi {{first_name}}, by {{due_date}}</p>',
    textContent: null,
    category: null,
    description: null,
    variables: [{ name: 'due_date', type: 'date' }],
    requiredVariables: null,
    type: 'custom',
    purpose: null,
    usageCount: 3,
    lastUsedAt: null,
    isActive: true,
    isDefault: false,
    tags: null,
    metadata: null,
    createdAt: '2026-12-01T10:00:00.000Z',
    updatedAt: '2026-12-01T10:00:00.000Z',
    deletedAt: null,
    ...over,
  };
}

const show = () => renderWithProviders(<MailTemplatesSettingsPage />);
const write = (html: string) => {
  const editor = screen.getByTestId('template-content-editor');
  editor.innerHTML = html;
  fireEvent.input(editor);
};

beforeAll(installPointerPolyfills);

beforeEach(() => {
  state.templates = { data: [template()], isLoading: false, isError: false };
  state.create.mockReset().mockResolvedValue({});
  state.update.mockReset().mockResolvedValue({});
  state.remove.mockReset().mockResolvedValue(undefined);
  state.denied = [];
  state.toast.success.mockReset();
  state.toast.error.mockReset();
});

describe('WeldMail templates settings', () => {
  it('shows the skeleton while loading, and says so when loading fails', () => {
    state.templates = { data: undefined, isLoading: true, isError: false };
    const { unmount } = show();
    expect(screen.getByTestId('skeleton')).toBeInTheDocument();
    unmount();
    state.templates = { data: undefined, isLoading: false, isError: true };
    show();
    expect(screen.getByRole('alert')).toHaveTextContent(ts.messages.loadFailed);
  });

  it('lists the templates by name with their subject and use', () => {
    state.templates.data = [template(), template({ id: 'tpl_2', name: 'Apology', subject: 'Sorry', isActive: false })];
    show();
    const rows = screen.getAllByRole('button', { name: new RegExp(`^${common.actions.edit} `) });
    expect(rows.map((row) => row.getAttribute('aria-label'))).toEqual(['Edit Apology', 'Edit Welcome']);
    expect(screen.getByText('Sorry')).toBeInTheDocument();
    expect(screen.getAllByText('3')).toHaveLength(2);
    expect(screen.getAllByText(ts.inactive)).toHaveLength(1);
  });

  it('creates a template with the variables it uses', async () => {
    const user = userEvent.setup();
    state.templates.data = [];
    show();
    expect(screen.getByText(ts.noTemplates)).toBeInTheDocument();
    await user.click(screen.getByTestId('template-new-btn'));
    fireEvent.change(await screen.findByLabelText(ts.name), { target: { value: ' Quote ' } });
    fireEvent.change(screen.getByLabelText(ts.subject), { target: { value: 'Quote {{number}}' } });
    write('<p onclick="x()">Hi {{first_name}}</p>');
    await user.click(screen.getByTestId('template-save-btn'));
    await waitFor(() =>
      expect(state.create).toHaveBeenCalledWith({
        name: 'Quote',
        subject: 'Quote {{number}}',
        htmlContent: '<p>Hi {{first_name}}</p>',
        textContent: 'Hi {{first_name}}',
        variables: [{ name: 'number', type: 'text' }],
      }),
    );
    expect(state.toast.success).toHaveBeenCalledWith(ts.messages.created);
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });

  it('says what is missing next to each field, and saves nothing', async () => {
    const user = userEvent.setup();
    show();
    await user.click(screen.getByTestId('template-new-btn'));
    await user.click(await screen.findByTestId('template-save-btn'));
    expect(screen.getByLabelText(ts.name)).toHaveAccessibleDescription(ts.messages.nameRequired);
    expect(screen.getByLabelText(ts.name)).toHaveFocus();
    expect(screen.getByText(ts.messages.subjectRequired)).toBeInTheDocument();
    expect(screen.getByText(ts.messages.contentRequired)).toBeInTheDocument();
    write('<p>Hi</p>');
    expect(screen.queryByText(ts.messages.contentRequired)).not.toBeInTheDocument();
    expect(state.create).not.toHaveBeenCalled();
  });

  it('edits a template from its row, keeping what is known about its variables', async () => {
    const user = userEvent.setup();
    show();
    await user.click(screen.getByRole('button', { name: 'Edit Welcome' }));
    await waitFor(() => expect(screen.getByTestId('template-content-editor')).toHaveTextContent('Hi {{first_name}}'));
    fireEvent.change(screen.getByLabelText(ts.subject), { target: { value: 'Hello' } });
    await user.click(screen.getByTestId('template-save-btn'));
    await waitFor(() =>
      expect(state.update).toHaveBeenCalledWith(
        expect.objectContaining({ id: 'tpl_1', subject: 'Hello', variables: [{ name: 'due_date', type: 'date' }] }),
      ),
    );
  });

  it('keeps the dialog open when saving fails', async () => {
    const user = userEvent.setup();
    state.update.mockRejectedValue(new Error('no'));
    show();
    await user.click(screen.getByRole('button', { name: 'Edit Welcome' }));
    await waitFor(() => expect(screen.getByTestId('template-content-editor')).toHaveTextContent('Hi'));
    await user.click(screen.getByTestId('template-save-btn'));
    await waitFor(() => expect(state.toast.error).toHaveBeenCalledWith(ts.messages.saveFailed));
    expect(screen.getByRole('dialog')).toBeInTheDocument();
  });

  it('deletes after confirming', async () => {
    const user = userEvent.setup();
    show();
    await user.click(screen.getByRole('button', { name: ROW_MENU }));
    await user.click(await screen.findByRole('menuitem', { name: common.actions.delete }));
    const dialog = await screen.findByRole('dialog');
    expect(dialog).toHaveTextContent(ts.deleteDescription.replace('{name}', 'Welcome'));
    fireEvent.click(within(dialog).getByRole('button', { name: common.actions.delete }));
    await waitFor(() => expect(state.remove).toHaveBeenCalledWith('tpl_1'));
    await waitFor(() => expect(state.toast.success).toHaveBeenCalledWith(ts.messages.deleted));
  });

  it('is a plain list for someone who may only read templates', () => {
    state.denied = ['weldmail:templates:create', 'weldmail:templates:update', 'weldmail:templates:delete'];
    show();
    expect(screen.getByText('Welcome')).toBeInTheDocument();
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });
});
