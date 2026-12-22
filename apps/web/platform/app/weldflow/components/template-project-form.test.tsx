import { describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { I18nProvider } from '@weldsuite/i18n/provider';
import { Dialog, DialogContent, DialogTitle } from '@weldsuite/ui/components/dialog';

const state = vi.hoisted(() => ({ failed: false, loading: false, error: vi.fn() }));
vi.mock('sonner', () => ({ toast: { error: state.error } }));
vi.mock('@/hooks/queries/use-project-closing-queries', () => ({
  useProjectTemplate: () => ({
    isError: state.failed,
    data: state.loading ? undefined : { blueprint: { roles: [{ key: 'lead', label: 'Lead' }] } },
  }),
}));
vi.mock('@/hooks/queries/use-settings-queries', () => ({
  useWorkspaceMemberDirectory: () => ({ data: { data: [{ userId: 'u1', name: 'Sam' }] } }),
}));

import { TemplateProjectForm } from './template-project-form';

// jsdom has no pointer capture, which the Radix Select asks for.
Element.prototype.hasPointerCapture ??= () => false;

describe('TemplateProjectForm', () => {
  it('creates from the name and start date, leaving an unfilled role out', async () => {
    const onSubmit = vi.fn().mockResolvedValue(undefined);
    render(
      <I18nProvider initialLanguage="en">
        <Dialog open>
          <DialogContent aria-describedby={undefined}>
            <DialogTitle>New project</DialogTitle>
            <TemplateProjectForm templateId="tpl_1" defaultStartDate="2027-01-04" onSubmit={onSubmit} onCancel={() => {}} />
          </DialogContent>
        </Dialog>
      </I18nProvider>,
    );

    const create = screen.getByRole('button', { name: 'Create project' });
    expect(create).toBeDisabled();
    await userEvent.type(screen.getByLabelText('Project name'), '  Website  ');
    await userEvent.click(create);

    await waitFor(() => expect(onSubmit).toHaveBeenCalledWith({ name: 'Website', startDate: '2027-01-04', roles: {} }));
  });

  it('gives a role to the picked person and keeps the form open when creating fails', async () => {
    const onSubmit = vi.fn().mockRejectedValue(new Error('down'));
    render(
      <I18nProvider initialLanguage="en">
        <Dialog open>
          <DialogContent aria-describedby={undefined}>
            <DialogTitle>New project</DialogTitle>
            <TemplateProjectForm templateId="tpl_1" defaultName="Website" defaultStartDate="2027-01-04" onSubmit={onSubmit} onCancel={() => {}} />
          </DialogContent>
        </Dialog>
      </I18nProvider>,
    );

    await userEvent.click(screen.getByRole('combobox', { name: 'Lead' }));
    await userEvent.click(screen.getByRole('option', { name: 'Sam' }));
    await userEvent.click(screen.getByRole('button', { name: 'Create project' }));

    await waitFor(() => expect(state.error).toHaveBeenCalledWith('The project could not be created'));
    expect(onSubmit).toHaveBeenCalledWith({ name: 'Website', startDate: '2027-01-04', roles: { lead: 'u1' } });
    expect(screen.getByRole('button', { name: 'Create project' })).toBeEnabled();
  });

  it('waits for the template, and says when it cannot be loaded', () => {
    state.loading = true;
    const view = () => (
      <I18nProvider initialLanguage="en">
        <TemplateProjectForm templateId="tpl_1" onSubmit={vi.fn()} onCancel={() => {}} />
      </I18nProvider>
    );
    const { rerender } = render(view());
    expect(screen.queryByRole('button', { name: 'Create project' })).toBeNull();
    state.failed = true;
    rerender(view());
    expect(screen.getByText('The template could not be loaded.')).toBeInTheDocument();
  });
});
