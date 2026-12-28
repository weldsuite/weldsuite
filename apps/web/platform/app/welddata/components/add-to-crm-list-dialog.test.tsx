/** Leads go to a CRM list that is there, or to one made on the spot. */
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { I18nProvider } from '@weldsuite/i18n/provider';

const env = vi.hoisted(() => ({
  lists: [] as unknown[],
  asked: vi.fn(),
  create: vi.fn(),
  convert: vi.fn(),
  toast: { success: vi.fn(), error: vi.fn() },
}));
vi.mock('sonner', () => ({ toast: env.toast }));
vi.mock('@/hooks/queries/use-lists-queries', () => ({
  useLists: (kind: string) => {
    env.asked(kind);
    return { data: { data: env.lists }, isLoading: false };
  },
  useCreateList: () => ({ mutateAsync: env.create, isPending: false }),
}));
vi.mock('@/hooks/queries/use-welddata-queries', () => ({
  useConvertToCrmList: () => ({ mutateAsync: env.convert, isPending: false }),
}));

import { AddToCrmListDialog } from './add-to-crm-list-dialog';

beforeAll(() => {
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
  Element.prototype.scrollIntoView = () => {};
});

const onAdded = vi.fn();
const onOpenChange = vi.fn();
const mount = (kind: 'person' | 'company' = 'person') =>
  render(
    <I18nProvider initialLanguage="en">
      <AddToCrmListDialog open onOpenChange={onOpenChange} kind={kind} leadIds={['l1', 'l2']} onAdded={onAdded} />
    </I18nProvider>,
  );
const type = (text: string) => userEvent.type(screen.getByRole('combobox'), text);

beforeEach(() => {
  vi.clearAllMocks();
  env.lists = [{ id: 'lst_1', name: 'Prospects' }, { id: 'lst_2', name: 'Partners' }];
  env.create.mockResolvedValue({ data: { id: 'lst_3' } });
  env.convert.mockResolvedValue({ added: 2 });
});

describe('adding leads to a CRM list', () => {
  it('adds them to the list that is picked, then closes', async () => {
    mount();
    await userEvent.click(screen.getByRole('option', { name: 'Partners' }));
    expect(env.convert).toHaveBeenCalledWith(expect.objectContaining({ listId: 'lst_2', leadIds: ['l1', 'l2'] }));
    await waitFor(() => expect(env.toast.success).toHaveBeenCalledWith('Added 2 to the CRM list'));
    expect(onOpenChange).toHaveBeenCalledWith(false);
    expect(onAdded).toHaveBeenCalledOnce();
  });

  it('finds a list by name and offers no second one of that name', async () => {
    mount();
    await type('prospects');
    expect(screen.getAllByRole('option').map((option) => option.textContent)).toEqual(['Prospects']);
  });

  it('makes a list of the leads\' kind on the spot', async () => {
    mount('company');
    expect(env.asked).toHaveBeenLastCalledWith('company');
    await type('Bakeries');
    await userEvent.click(screen.getByRole('option', { name: 'Create list "Bakeries"' }));
    expect(env.create).toHaveBeenCalledWith(expect.objectContaining({ name: 'Bakeries', kind: 'company' }));
    await waitFor(() => expect(env.convert).toHaveBeenCalledWith(expect.objectContaining({ listId: 'lst_3' })));
  });

  it.each([['the list could not be made', 'create'], ['the leads could not be added', 'convert']] as const)(
    'stays open when %s',
    async (_, step) => {
      env[step].mockRejectedValue(new Error('offline'));
      mount();
      await type('Bakeries');
      await userEvent.click(screen.getByRole('option', { name: 'Create list "Bakeries"' }));
      await waitFor(() => expect(env.toast.error).toHaveBeenCalledExactlyOnceWith('Could not add to CRM list'));
      expect(onOpenChange).not.toHaveBeenCalled();
      expect(onAdded).not.toHaveBeenCalled();
    },
  );

  it('says how to start when there are no lists', () => {
    env.lists = [];
    mount();
    expect(screen.getByText('No people lists yet. Type a name to create one.')).toBeInTheDocument();
  });
});
