import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { en } from '@weldsuite/i18n/locales/en';

const tot = en.settings.objectTemplates;

const m = vi.hoisted(() => ({
  templates: [] as unknown[],
  type: null as string | null,
  mutation: { mutateAsync: vi.fn(), isPending: false },
}));

vi.mock('@/lib/i18n', async (importOriginal) => {
  const { en: strings } = await import('@weldsuite/i18n/locales/en');
  return {
    ...(await importOriginal<typeof import('@/lib/i18n')>()),
    getTranslations: (namespace: keyof typeof strings) => strings[namespace],
  };
});
vi.mock('@weldsuite/i18n/client', () => ({ useTranslations: () => (key: string) => key }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock('@/lib/router', () => ({ useSearchParams: () => new URLSearchParams(m.type ? { type: m.type } : {}) }));
vi.mock('@/hooks/queries/use-object-templates-queries', () => ({
  useObjectTemplates: () => ({ data: m.templates, isLoading: false }),
  useCreateObjectTemplate: () => m.mutation,
  useUpdateObjectTemplate: () => m.mutation,
  useDeleteObjectTemplate: () => m.mutation,
}));
vi.mock('./template-dialog', () => ({ TemplateDialog: () => null }));

import { ObjectTemplatesManager } from './object-templates-manager';

const template = (over: Record<string, unknown>) => ({
  id: 'tpl',
  entityType: 'company',
  name: 'Template',
  slug: 'template',
  description: null,
  fields: [],
  ...over,
});

beforeEach(() => {
  m.type = null;
  m.templates = [
    template({ id: 'a', name: 'Supplier', slug: 'supplier', description: 'For vendors', fields: ['cf:payment_terms'] }),
    template({ id: 'b', name: 'Lead', slug: 'lead-intake', entityType: 'person' }),
  ];
});

const shown = () => ['Supplier', 'Lead'].filter((name) => screen.queryByText(name));

async function search(text: string) {
  await userEvent.click(screen.getByRole('button', { name: tot.searchPlaceholder }));
  await userEvent.type(screen.getByPlaceholderText(tot.searchPlaceholder), text);
}

describe('ObjectTemplatesManager', () => {
  it('searches name, slug, description and field names', async () => {
    render(<ObjectTemplatesManager />);
    expect(shown()).toEqual(['Supplier', 'Lead']);
    await search('intake');
    expect(shown()).toEqual(['Lead']);
    await userEvent.clear(screen.getByPlaceholderText(tot.searchPlaceholder));
    await userEvent.type(screen.getByPlaceholderText(tot.searchPlaceholder), 'payment_terms');
    expect(shown()).toEqual(['Supplier']);
    await userEvent.clear(screen.getByPlaceholderText(tot.searchPlaceholder));
    await userEvent.type(screen.getByPlaceholderText(tot.searchPlaceholder), 'vendors');
    expect(shown()).toEqual(['Supplier']);
  });

  it('says when nothing matches the search', async () => {
    render(<ObjectTemplatesManager />);
    await search('nothing like this');
    expect(screen.getByText(tot.noMatch)).toBeInTheDocument();
  });

  it('says there are no templates yet', () => {
    m.templates = [];
    render(<ObjectTemplatesManager />);
    expect(screen.getByText(tot.noTemplates)).toBeInTheDocument();
  });

  it('names the object when it has no templates yet', () => {
    m.templates = [];
    m.type = 'company';
    render(<ObjectTemplatesManager />);
    expect(screen.getByText(/^No templates yet for /)).toBeInTheDocument();
  });

  it('asks before deleting a template, naming it (TASK-995)', async () => {
    m.mutation.mutateAsync.mockReset().mockResolvedValue(undefined);
    render(<ObjectTemplatesManager />);
    await userEvent.click(screen.getAllByRole('button', { name: tot.openMenu })[0]);
    await userEvent.click(await screen.findByRole('menuitem', { name: tot.menu.delete }));
    const dialog = await screen.findByRole('dialog');
    expect(dialog).toHaveTextContent('Supplier');
    expect(m.mutation.mutateAsync).not.toHaveBeenCalled();
    await userEvent.click(within(dialog).getByRole('button', { name: tot.menu.delete }));
    expect(m.mutation.mutateAsync).toHaveBeenCalledWith('a');
  });
});
