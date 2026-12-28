import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { en } from '@weldsuite/i18n/locales/en';
import type { CustomObject } from '@/hooks/queries/use-custom-objects-queries';

const m = vi.hoisted(() => ({
  objects: { data: undefined, isLoading: false } as { data: unknown; isLoading: boolean; isError?: boolean; refetch?: () => void },
  push: vi.fn(),
}));

vi.mock('@/lib/router', () => ({ useRouter: () => ({ push: m.push }) }));
vi.mock('@/lib/i18n/provider', async () => {
  const { en: locale } = await import('@weldsuite/i18n/locales/en');
  return { useI18n: () => ({ t: locale }) };
});
vi.mock('@/hooks/queries/use-custom-objects-queries', () => ({
  useCustomObjects: () => m.objects,
}));
vi.mock('./create-object-dialog', () => ({
  CreateObjectDialog: ({ open }: { open: boolean }) => (open ? <div data-testid="create-dialog" /> : null),
}));

import CustomObjectsSettingsPage from './page';

const t = en.weldobjects;

function object(overrides: Partial<CustomObject> = {}): CustomObject {
  return {
    id: 'obj_1',
    slug: 'machines',
    entityKey: 'co_machines',
    labelSingular: 'Machine',
    labelPlural: 'Machines',
    description: null,
    icon: 'Wrench',
    color: null,
    status: 'active',
    titleFieldId: null,
    enableEvents: true,
    enableSearch: true,
    enableAgentTools: false,
    enableExternalApi: false,
    listConfig: {},
    sortOrder: 0,
    recordCount: 12,
    fieldCount: 4,
    ...overrides,
  };
}

beforeEach(() => {
  m.objects = { data: [], isLoading: false };
  m.push.mockReset();
});

describe('CustomObjectsSettingsPage', () => {
  it('shows skeletons while loading', () => {
    m.objects = { data: undefined, isLoading: true };
    render(<CustomObjectsSettingsPage />);
    expect(screen.queryByText(t.settings.emptyTitle)).not.toBeInTheDocument();
    expect(screen.getByText(t.settings.title)).toBeInTheDocument();
  });

  it('keeps the headers and one line when empty, and opens the create dialog', () => {
    render(<CustomObjectsSettingsPage />);
    expect(screen.getByText(t.settings.emptyTitle)).toBeInTheDocument();
    expect(screen.getByText(t.list.nameColumn)).toBeInTheDocument();
    expect(screen.getByText(t.settings.fields)).toBeInTheDocument();
    expect(screen.getByText(t.settings.records)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: t.settings.newObject }));
    expect(screen.getByTestId('create-dialog')).toBeInTheDocument();
  });

  it('renders each object with status, description or slug, and counts', () => {
    m.objects = {
      data: [
        object(),
        object({ id: 'obj_2', labelPlural: 'Trucks', slug: 'trucks', status: 'draft', description: 'Fleet', recordCount: undefined, fieldCount: undefined }),
      ],
      isLoading: false,
    };
    render(<CustomObjectsSettingsPage />);
    expect(screen.getByText('Machines')).toBeInTheDocument();
    expect(screen.getByText(t.settings.status.active)).toBeInTheDocument();
    expect(screen.getByText('/objects/machines')).toBeInTheDocument();
    expect(screen.getByText('12')).toBeInTheDocument();
    expect(screen.getByText('4')).toBeInTheDocument();
    expect(screen.getByText(t.settings.status.draft)).toBeInTheDocument();
    expect(screen.getByText('Fleet')).toBeInTheDocument();
    expect(screen.getAllByText('0')).toHaveLength(2);
  });

  it('opens the builder on row click', () => {
    m.objects = { data: [object()], isLoading: false };
    render(<CustomObjectsSettingsPage />);
    fireEvent.click(screen.getByRole('button', { name: 'Machines' }));
    expect(m.push).toHaveBeenCalledWith('/settings/custom-objects/obj_1');
  });

  it('says that loading failed, and tries again (TASK-972)', () => {
    const refetch = vi.fn();
    m.objects = { data: undefined, isLoading: false, isError: true, refetch };
    render(<CustomObjectsSettingsPage />);
    expect(screen.queryByText(t.settings.emptyTitle)).not.toBeInTheDocument();
    fireEvent.click(within(screen.getByRole('alert')).getByRole('button'));
    expect(refetch).toHaveBeenCalled();
  });
});
