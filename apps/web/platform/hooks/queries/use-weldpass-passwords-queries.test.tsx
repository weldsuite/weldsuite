/**
 * The WeldPass item template hooks: the list caches like any list, and a
 * change to a template refreshes it before the mutation settles.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';

const api = vi.hoisted(() => ({
  listTemplates: vi.fn(),
  createTemplate: vi.fn(),
  updateTemplate: vi.fn(),
  deleteTemplate: vi.fn(),
}));

vi.mock('@/lib/api/use-app-api', () => ({ useAppApi: () => ({ weldpassPasswords: api }) }));

import {
  useCreateWeldPassTemplate,
  useDeleteWeldPassTemplate,
  useUpdateWeldPassTemplate,
  useWeldPassTemplates,
  weldpassPasswordKeys,
} from './use-weldpass-passwords-queries';

function newClient() {
  return new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
}

function wrapperFor(client: QueryClient) {
  return function Wrapper({ children }: { children: ReactNode }) {
    return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  };
}

const template = {
  id: 'wpl_1',
  name: 'Router',
  icon: null,
  type: 'login',
  fields: [],
  createdBy: null,
  updatedBy: null,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
};

beforeEach(() => {
  Object.values(api).forEach((fn) => fn.mockReset());
  api.listTemplates.mockResolvedValue({ data: [template] });
  api.createTemplate.mockResolvedValue({ data: template });
  api.updateTemplate.mockResolvedValue({ data: template });
  api.deleteTemplate.mockResolvedValue(undefined);
});

describe('WeldPass template hooks', () => {
  it('loads the workspace templates', async () => {
    const { result } = renderHook(() => useWeldPassTemplates(), { wrapper: wrapperFor(newClient()) });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.data).toEqual([template]);
  });

  it('waits until it is enabled', () => {
    renderHook(() => useWeldPassTemplates(false), { wrapper: wrapperFor(newClient()) });
    expect(api.listTemplates).not.toHaveBeenCalled();
  });

  // Each hook, as a function that runs its mutation once.
  const changes: [string, () => () => Promise<unknown>][] = [
    [
      'creating',
      () => {
        const create = useCreateWeldPassTemplate();
        return () => create.mutateAsync({ name: 'Router', icon: null, type: 'login', fields: [] });
      },
    ],
    [
      'updating',
      () => {
        const update = useUpdateWeldPassTemplate();
        return () => update.mutateAsync({ templateId: 'wpl_1', template: { name: 'Home' } });
      },
    ],
    [
      'deleting',
      () => {
        const remove = useDeleteWeldPassTemplate();
        return () => remove.mutateAsync('wpl_1');
      },
    ],
  ];

  it.each(changes)('refreshes the list after %s a template', async (_, useChange) => {
    const client = newClient();
    const invalidate = vi.spyOn(client, 'invalidateQueries');
    const { result } = renderHook(useChange, { wrapper: wrapperFor(client) });

    await act(async () => {
      await result.current();
    });

    expect(invalidate).toHaveBeenCalledWith({ queryKey: weldpassPasswordKeys.templates() });
  });

  it('sends the template id and the change to the update call', async () => {
    const { result } = renderHook(() => useUpdateWeldPassTemplate(), {
      wrapper: wrapperFor(newClient()),
    });
    await act(async () => {
      await result.current.mutateAsync({ templateId: 'wpl_1', template: { name: 'Home' } });
    });
    expect(api.updateTemplate).toHaveBeenCalledWith('wpl_1', { name: 'Home' });
  });
});
