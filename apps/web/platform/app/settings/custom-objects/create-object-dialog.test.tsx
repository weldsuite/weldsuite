import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { en } from '@weldsuite/i18n/locales/en';

const m = vi.hoisted(() => ({ create: vi.fn(), push: vi.fn(), toastError: vi.fn() }));

vi.mock('@/lib/router', () => ({ useRouter: () => ({ push: m.push }) }));
vi.mock('@/lib/i18n/provider', async () => {
  const { en: locale } = await import('@weldsuite/i18n/locales/en');
  return { useI18n: () => ({ t: locale }) };
});
vi.mock('@/hooks/queries/use-custom-objects-queries', () => ({ useCreateCustomObject: () => ({ mutateAsync: m.create }) }));
vi.mock('sonner', () => ({ toast: { error: m.toastError } }));

import { CreateObjectDialog } from './create-object-dialog';

const t = en.weldobjects;

/** The dialog's fields in order: plural, singular, slug, description. */
function open() {
  const onOpenChange = vi.fn();
  render(<CreateObjectDialog open onOpenChange={onOpenChange} />);
  const [plural, singular, slug, description] = screen.getAllByRole('textbox');
  return { user: userEvent.setup(), onOpenChange, plural, singular, slug, description, submit: screen.getByRole('button', { name: t.create.submit }) };
}

beforeEach(() => {
  vi.clearAllMocks();
  m.create.mockResolvedValue({ id: 'obj_1' });
});

describe('CreateObjectDialog', () => {
  it('fills the singular and the slug from the plural, and creates a draft', async () => {
    const { user, onOpenChange, plural, singular, slug, submit } = open();
    expect(submit).toBeDisabled();
    await user.type(plural, 'Company cars');
    expect(singular).toHaveValue('Company car');
    expect(slug).toHaveValue('company_cars');
    await user.click(submit);
    await waitFor(() => expect(m.push).toHaveBeenCalledWith('/settings/custom-objects/obj_1'));
    expect(m.create).toHaveBeenCalledWith({
      slug: 'company_cars',
      labelSingular: 'Company car',
      labelPlural: 'Company cars',
      description: undefined,
      status: 'draft',
    });
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it('keeps a singular and a slug the user chose', async () => {
    const { user, plural, singular, slug } = open();
    await user.type(singular, 'Vehicle');
    await user.type(slug, 'FLEET');
    await user.type(plural, 'Cars');
    expect(singular).toHaveValue('Vehicle');
    expect(slug).toHaveValue('fleet');
  });

  it('does not take a slug that starts with a digit', async () => {
    const { user, plural, slug, submit } = open();
    await user.type(plural, 'Cars');
    await user.clear(slug);
    await user.type(slug, '4x4');
    expect(submit).toBeDisabled();
  });

  it('stays open and says why when the object cannot be created', async () => {
    m.create.mockRejectedValue(new Error('This slug is taken'));
    const { user, onOpenChange, plural, submit } = open();
    await user.type(plural, 'Cars');
    await user.click(submit);
    await waitFor(() => expect(m.toastError).toHaveBeenCalledWith('This slug is taken'));
    expect(onOpenChange).not.toHaveBeenCalled();
    expect(m.push).not.toHaveBeenCalled();
  });
});
