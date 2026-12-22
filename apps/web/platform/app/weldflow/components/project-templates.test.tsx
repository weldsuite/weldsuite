import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { I18nProvider } from '@weldsuite/i18n/provider';

const api = vi.hoisted(() => ({
  listTemplates: vi.fn(),
  updateTemplate: vi.fn(),
  deleteTemplate: vi.fn(),
  canManage: true,
  success: vi.fn(),
  error: vi.fn(),
}));
vi.mock('@/lib/api/use-app-api', () => ({ useAppApi: () => ({ projectClosing: api }) }));
vi.mock('sonner', () => ({ toast: { success: api.success, error: api.error } }));
vi.mock('@weldsuite/permissions/react', () => ({ usePermissionsMaybe: () => ({ can: () => api.canManage }) }));
vi.mock('@/lib/i18n', async () => {
  const { en } = await import('@weldsuite/i18n/locales/en');
  return { getTranslations: () => en.settings };
});
vi.mock('@/app/settings/apps/task-scheduling-switch', () => ({ TaskSchedulingSwitch: () => null }));

import WeldFlowSettingsPage from '@/app/settings/apps/weldflow/page';
import { TemplatePicker } from './template-picker';

// jsdom has no pointer capture, which the Radix Select asks for.
Element.prototype.hasPointerCapture ??= () => false;

const template = {
  id: 'tpl_1',
  name: 'Website launch',
  description: 'For websites',
  shared: true,
  summary: { tasks: 3 },
  usageCount: 1,
};

function mount(ui: ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <I18nProvider initialLanguage="en">{ui}</I18nProvider>
    </QueryClientProvider>,
  );
  return userEvent.setup();
}

beforeEach(() => {
  vi.clearAllMocks();
  api.canManage = true;
  api.listTemplates.mockResolvedValue({ data: [template], pagination: { hasMore: false, cursor: null } });
  api.updateTemplate.mockResolvedValue({ data: template });
  api.deleteTemplate.mockResolvedValue(undefined);
});

describe('project templates in Settings', () => {
  it('lists the templates and saves a rename', async () => {
    const user = mount(<WeldFlowSettingsPage />);
    expect(await screen.findByText('Website launch')).toBeInTheDocument();
    expect(screen.getByText('3 tasks · Used for 1 project')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Edit template: Website launch' }));
    const dialog = screen.getByRole('dialog');
    const name = within(dialog).getByLabelText('Template name');
    await user.clear(name);
    await user.type(name, 'Web project');
    await user.clear(within(dialog).getByLabelText('Description'));
    await user.click(within(dialog).getByRole('switch'));
    await user.click(within(dialog).getByRole('button', { name: 'Save' }));

    await waitFor(() =>
      expect(api.updateTemplate).toHaveBeenCalledWith('tpl_1', { name: 'Web project', description: null, shared: false }),
    );
    expect(api.success).toHaveBeenCalledWith('Template saved');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('deletes after a confirmation and reports a failure', async () => {
    api.deleteTemplate.mockRejectedValueOnce(new Error('down'));
    const user = mount(<WeldFlowSettingsPage />);
    await user.click(await screen.findByRole('button', { name: 'Delete template: Website launch' }));
    const confirm = () => within(screen.getByRole('dialog')).getByRole('button', { name: 'Delete template' });
    await user.click(confirm());
    await waitFor(() => expect(api.error).toHaveBeenCalledWith('The template could not be deleted'));
    await user.click(confirm());
    await waitFor(() => expect(api.success).toHaveBeenCalledWith('Template deleted'));
    expect(api.deleteTemplate).toHaveBeenCalledWith('tpl_1');
  });

  it('reports a failed rename', async () => {
    api.updateTemplate.mockRejectedValue(new Error('down'));
    const user = mount(<WeldFlowSettingsPage />);
    await user.click(await screen.findByRole('button', { name: 'Edit template: Website launch' }));
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(api.error).toHaveBeenCalledWith('The template could not be saved'));
  });

  it('says when there are none, and hides the section from who may not manage them', async () => {
    api.listTemplates.mockResolvedValue({ data: [], pagination: { hasMore: false, cursor: null } });
    mount(<WeldFlowSettingsPage />);
    expect(await screen.findByText(/No templates yet/)).toBeInTheDocument();

    api.canManage = false;
    mount(<WeldFlowSettingsPage />);
    expect(screen.getAllByText('Project templates')).toHaveLength(1);
  });

  it('says when the templates cannot be loaded', async () => {
    // A refusal is not retried, so the message shows at once.
    api.listTemplates.mockRejectedValue(Object.assign(new Error('no'), { isApiError: true, status: 403 }));
    mount(<WeldFlowSettingsPage />);
    expect(await screen.findByText('The templates could not be loaded.')).toBeInTheDocument();
  });
});

describe('TemplatePicker', () => {
  it('offers the templates of every page next to a blank project', async () => {
    api.listTemplates
      .mockResolvedValueOnce({ data: [template], pagination: { hasMore: true, cursor: 'tpl_1' } })
      .mockResolvedValueOnce({ data: [{ ...template, id: 'tpl_2', name: 'Migration' }], pagination: { hasMore: false, cursor: null } });
    const onChange = vi.fn();
    const user = mount(<TemplatePicker value="" onChange={onChange} />);

    await user.click(await screen.findByRole('combobox', { name: 'Start from' }));
    expect(screen.getByRole('option', { name: 'Blank project' })).toBeInTheDocument();
    await user.click(screen.getByRole('option', { name: 'Migration' }));
    expect(onChange).toHaveBeenCalledWith('tpl_2');
  });
});
