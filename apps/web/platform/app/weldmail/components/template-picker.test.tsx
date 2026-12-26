import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { en } from '@weldsuite/i18n/locales/en';
import type { MailTemplateRow } from '@weldsuite/app-api-client/domains/mail-templates';

const state = vi.hoisted(() => ({
  templates: { data: undefined as unknown, isLoading: false, isError: false },
  options: vi.fn(),
  render: vi.fn(),
  can: true,
  push: vi.fn(),
  toast: { success: vi.fn(), error: vi.fn() },
}));

vi.mock('@/hooks/queries/use-mail-queries', () => ({
  useMailTemplates: (options: unknown) => {
    state.options(options);
    return state.templates;
  },
  useRenderMailTemplate: () => ({ mutateAsync: state.render, isPending: false }),
}));
vi.mock('@weldsuite/permissions/react', () => ({ usePermissionsMaybe: () => ({ can: () => state.can }) }));
vi.mock('@/lib/router', () => ({ useRouter: () => ({ push: state.push }) }));
vi.mock('sonner', () => ({ toast: state.toast }));

import { installPointerPolyfills, renderWithProviders } from '@/app/weldbooks/banking/feeds/test-support';
import { TemplatePicker, TEMPLATE_SETTINGS_HREF } from './template-picker';

const strings = en.mail.templates;

function template(over: Partial<MailTemplateRow> = {}): MailTemplateRow {
  return {
    id: 'tpl_1',
    name: 'Welcome',
    subject: 'Welcome {{first_name}}',
    htmlContent: '<p>Hi {{first_name}}</p>',
    textContent: 'Hi {{first_name}}',
    category: null,
    description: null,
    variables: null,
    requiredVariables: null,
    type: 'custom',
    purpose: null,
    usageCount: 0,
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

const quote = template({
  id: 'tpl_2',
  name: 'Quote',
  subject: 'Quote {{number}}',
  htmlContent: '<p>Hi {{first_name}}, answer by {{due_date}}</p>',
  textContent: null,
  variables: [
    { name: 'number', type: 'number', defaultValue: 7 },
    { name: 'due_date', type: 'text', description: 'Answer before' },
  ],
});

const onInsert = vi.fn();
const openPicker = async () => {
  const user = userEvent.setup();
  renderWithProviders(<TemplatePicker onInsert={onInsert} />);
  await user.click(screen.getByRole('button', { name: strings.insert }));
  return user;
};

beforeAll(installPointerPolyfills);

beforeEach(() => {
  state.templates = { data: [template(), quote], isLoading: false, isError: false };
  state.can = true;
  state.options.mockReset();
  state.render.mockReset().mockResolvedValue({
    subject: 'Welcome {{first_name}}',
    htmlContent: '<p>Hi {{first_name}}</p><script>x()</script>',
    textContent: null,
  });
  state.push.mockReset();
  state.toast.error.mockReset();
  onInsert.mockReset();
});

describe('TemplatePicker', () => {
  it('loads the active templates once it opens', async () => {
    await openPicker();
    expect(state.options.mock.calls[0][0]).toEqual({ activeOnly: true, enabled: false });
    expect(state.options).toHaveBeenLastCalledWith({ activeOnly: true, enabled: true });
  });

  it('inserts a template with only recipient variables right away, cleaned, with those left in', async () => {
    const user = await openPicker();
    await user.click(await screen.findByText('Welcome'));
    await waitFor(() =>
      expect(onInsert).toHaveBeenCalledWith({
        subject: 'Welcome {{first_name}}',
        html: '<p>Hi {{first_name}}</p>',
        text: 'Hi {{first_name}}',
      }),
    );
    expect(state.render).toHaveBeenCalledWith({ id: 'tpl_1', variables: { first_name: '{{first_name}}' } });
  });

  it('asks for the values of the other variables first', async () => {
    // The dialog holds the focus while it is open, so the editor could not take the template yet.
    let openDialogs = -1;
    onInsert.mockImplementation(() => {
      openDialogs = document.querySelectorAll('[role="dialog"]').length;
    });
    const user = await openPicker();
    await user.click(await screen.findByText('Quote'));
    expect(await screen.findByRole('dialog', { name: 'Fill in "Quote"' })).toBeInTheDocument();
    expect(state.render).not.toHaveBeenCalled();
    expect(screen.getByLabelText('Number')).toHaveValue(7);
    await user.type(screen.getByLabelText('Answer before'), 'Friday');
    await user.click(screen.getByTestId('template-values-submit'));
    await waitFor(() =>
      expect(state.render).toHaveBeenCalledWith({
        id: 'tpl_2',
        variables: { number: '7', due_date: 'Friday', first_name: '{{first_name}}' },
      }),
    );
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    await waitFor(() => expect(onInsert).toHaveBeenCalledTimes(1));
    expect(openDialogs).toBe(0);
  });

  it('keeps key presses in the dialog away from the compose window, which sends on Ctrl+Enter', async () => {
    const user = userEvent.setup();
    const onKeyDown = vi.fn();
    renderWithProviders(
      <div role="presentation" onKeyDown={onKeyDown}>
        <TemplatePicker onInsert={onInsert} />
      </div>,
    );
    await user.click(screen.getByRole('button', { name: strings.insert }));
    await user.click(await screen.findByText('Quote'));
    onKeyDown.mockClear();
    fireEvent.keyDown(await screen.findByLabelText('Answer before'), { key: 'Enter', ctrlKey: true });
    expect(onKeyDown).not.toHaveBeenCalled();
  });

  it('says so and keeps the values when the template cannot be rendered', async () => {
    state.render.mockRejectedValue(new Error('no'));
    const user = await openPicker();
    await user.click(await screen.findByText('Quote'));
    await user.type(await screen.findByLabelText('Answer before'), 'Friday');
    await user.click(screen.getByTestId('template-values-submit'));
    await waitFor(() => expect(state.toast.error).toHaveBeenCalledWith(strings.insertFailed));
    expect(screen.getByLabelText('Answer before')).toHaveValue('Friday');
    expect(onInsert).not.toHaveBeenCalled();
  });

  it('drops a template that is still being filled in when the dialog is cancelled', async () => {
    let finish: (value: unknown) => void = () => undefined;
    state.render.mockReturnValueOnce(new Promise((resolve) => (finish = resolve)));
    const user = await openPicker();
    await user.click(await screen.findByText('Quote'));
    await user.click(await screen.findByTestId('template-values-submit'));
    await user.click(screen.getByRole('button', { name: en.common.actions.cancel }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    await act(async () => finish({ subject: 'Old', htmlContent: '<p>Old</p>', textContent: null }));

    // Nor does it turn up when the next dialog closes.
    await user.click(screen.getByRole('button', { name: strings.insert }));
    await user.click(await screen.findByText('Quote'));
    await user.click(await screen.findByRole('button', { name: en.common.actions.cancel }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(onInsert).not.toHaveBeenCalled();
  });

  it('finds a template by its subject, and links to the settings', async () => {
    const user = await openPicker();
    await user.type(screen.getByPlaceholderText(strings.search), 'number');
    await waitFor(() => expect(screen.queryByText('Welcome')).not.toBeInTheDocument());
    expect(screen.getByText('Quote')).toBeInTheDocument();
    await user.click(screen.getByText(strings.manage));
    expect(state.push).toHaveBeenCalledWith(TEMPLATE_SETTINGS_HREF);
  });

  it('says there are none yet, or that loading failed', async () => {
    state.templates = { data: [], isLoading: false, isError: false };
    await openPicker();
    expect(await screen.findByText(strings.noneYet)).toBeInTheDocument();
  });

  it('is not there for someone who may not read templates', () => {
    state.can = false;
    renderWithProviders(<TemplatePicker onInsert={onInsert} />);
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });
});
