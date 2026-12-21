import { describe, it, expect, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ApiError } from '@weldsuite/api-client';
import { en } from '@weldsuite/i18n/locales/en';

// `crm.customerStatus.*` paths read from the English locale.
vi.mock('@weldsuite/i18n/client', async () => {
  const { en: english } = await import('@weldsuite/i18n/locales/en');
  const read = (path: string) =>
    path.split('.').reduce<unknown>((node, part) => (node as Record<string, unknown> | undefined)?.[part], english);
  return { useTranslations: () => (path: string) => String(read(path) ?? path) };
});
vi.mock('@/lib/i18n/provider', async () => {
  const { en: english } = await import('@weldsuite/i18n/locales/en');
  return { useI18n: () => ({ t: english, language: 'en' }) };
});

import type { CustomerStatus } from '@weldsuite/core-api-client/schemas/customer-statuses';
import { StatusFormDialog } from './status-form-dialog';

const ts = en.crm.settings.customerStatuses;

function renderDialog(onSubmit = vi.fn(), status?: CustomerStatus) {
  render(<StatusFormDialog open onOpenChange={vi.fn()} status={status} onSubmit={onSubmit} isPending={false} />);
  return onSubmit;
}

function status(fields: Partial<CustomerStatus>): CustomerStatus {
  return {
    id: 'ccst_1',
    name: 'On hold',
    slug: 'on_hold',
    color: 'amber',
    sortOrder: 0,
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-01T00:00:00.000Z',
    ...fields,
  };
}

describe('StatusFormDialog', () => {
  it('shows a 409 from the API on the Slug field', async () => {
    const onSubmit = renderDialog(vi.fn().mockRejectedValue(new ApiError("Slug 'on_hold' is already in use", 409)));
    await userEvent.type(screen.getByLabelText(ts.form.name), 'On hold');
    await userEvent.click(screen.getByRole('button', { name: ts.form.create }));

    await waitFor(() => expect(onSubmit).toHaveBeenCalled());
    expect(await screen.findByText(ts.form.slugTaken.replace('{slug}', 'on_hold'))).toBeInTheDocument();
  });

  it('sends a built-in slug to the API, which brings a deleted built-in status back', async () => {
    const onSubmit = renderDialog(vi.fn().mockResolvedValue(undefined));
    await userEvent.type(screen.getByLabelText(ts.form.name), 'Churned');
    await userEvent.click(screen.getByRole('button', { name: ts.form.create }));

    await waitFor(() => expect(onSubmit).toHaveBeenCalledWith(expect.objectContaining({ slug: 'churned' })));
  });

  it('edits a built-in status by name and colour, keeping its slug', async () => {
    const onSubmit = renderDialog(
      vi.fn().mockResolvedValue(undefined),
      status({ id: 'ccst_prospect', name: 'Prospect', slug: 'prospect', color: 'blue' }),
    );
    const slug = screen.getByLabelText(ts.form.slug);
    expect(slug).toHaveAttribute('readonly');
    expect(slug).toHaveAccessibleDescription(ts.form.slugLocked);
    expect(screen.getByLabelText(ts.form.name)).toHaveValue(en.crm.customerStatus.prospect);

    await userEvent.clear(screen.getByLabelText(ts.form.name));
    await userEvent.type(screen.getByLabelText(ts.form.name), 'Lead in');
    await userEvent.click(screen.getByRole('button', { name: ts.form.save }));

    await waitFor(() =>
      expect(onSubmit).toHaveBeenCalledWith(expect.objectContaining({ name: 'Lead in', slug: 'prospect' })),
    );
  });

  it("leaves a workspace's own status's slug editable", () => {
    renderDialog(vi.fn(), status({}));
    expect(screen.getByLabelText(ts.form.slug)).not.toHaveAttribute('readonly');
  });
});
