import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const weldhr = vi.hoisted(() => ({
  listCustomFields: vi.fn(),
  customFieldUsage: vi.fn(),
  createCustomField: vi.fn(),
  updateCustomField: vi.fn(),
  deleteCustomField: vi.fn(),
  reorderCustomFields: vi.fn(),
  uploadCustomFieldFile: vi.fn(),
  customFieldFile: vi.fn(),
  meCustomFields: vi.fn(),
  meUpdateCustomFields: vi.fn(),
  meUploadCustomFieldFile: vi.fn(),
  meCustomFieldFile: vi.fn(),
}));
vi.mock('@/lib/api/use-app-api', () => ({ useAppApi: () => ({ weldhr }) }));

import {
  useCreateHrCustomField,
  useDeleteHrCustomField,
  useDownloadHrCustomFieldFile,
  useHrCustomFields,
  useHrCustomFieldUsage,
  useMyHrCustomFields,
  useMyHrDownloadCustomFieldFile,
  useMyHrUpdateCustomFields,
  useMyHrUploadCustomFieldFile,
  useReorderHrCustomFields,
  useUpdateHrCustomField,
  useUploadHrCustomFieldFile,
} from './use-weldhr-queries';

function setup() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

const FILE = new File(['x'], 'permit.pdf');

describe('custom field hooks', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    for (const call of Object.values(weldhr)) call.mockResolvedValue({ data: [] });
  });

  it('counts the employees with something in a field', async () => {
    weldhr.customFieldUsage.mockResolvedValue({ data: { employees: 3 } });
    const { result } = renderHook(() => useHrCustomFieldUsage('cf_1'), { wrapper: setup() });
    await waitFor(() => expect(result.current.data).toBe(3));
    expect(weldhr.customFieldUsage).toHaveBeenCalledWith('cf_1');
  });

  it('loads the fields again after each change to them', async () => {
    const { result } = renderHook(
      () => ({
        fields: useHrCustomFields(),
        create: useCreateHrCustomField(),
        update: useUpdateHrCustomField(),
        remove: useDeleteHrCustomField(),
        reorder: useReorderHrCustomFields(),
        upload: useUploadHrCustomFieldFile('emp_1'),
      }),
      { wrapper: setup() },
    );
    await waitFor(() => expect(result.current.fields.isSuccess).toBe(true));

    const input = {
      name: 'Shirt size',
      slug: 'shirt_size',
      fieldType: 'text' as const,
      access: { manager: 'none' as const, employee: 'none' as const, others: 'none' as const },
    };
    const changes: [() => Promise<unknown>, ReturnType<typeof vi.fn>, unknown[]][] = [
      [() => result.current.create.mutateAsync(input), weldhr.createCustomField, [input]],
      [() => result.current.update.mutateAsync({ id: 'cf_1', archived: true }), weldhr.updateCustomField, ['cf_1', { archived: true }]],
      [() => result.current.remove.mutateAsync('cf_1'), weldhr.deleteCustomField, ['cf_1']],
      [() => result.current.reorder.mutateAsync(['cf_2', 'cf_1']), weldhr.reorderCustomFields, [['cf_2', 'cf_1']]],
      [() => result.current.upload.mutateAsync({ fieldId: 'cf_1', file: FILE }), weldhr.uploadCustomFieldFile, ['emp_1', 'cf_1', FILE]],
    ];
    for (const [change, call, args] of changes) {
      const before = weldhr.listCustomFields.mock.calls.length;
      await act(change);
      expect(call).toHaveBeenCalledWith(...args);
      await waitFor(() => expect(weldhr.listCustomFields.mock.calls.length).toBeGreaterThan(before));
    }
  });

  it('reads and changes the employee’s own fields through My HR', async () => {
    weldhr.meCustomFields.mockResolvedValue({ data: { fields: [], values: { locker: '12' } } });
    const { result } = renderHook(
      () => ({ mine: useMyHrCustomFields(), update: useMyHrUpdateCustomFields(), upload: useMyHrUploadCustomFieldFile() }),
      { wrapper: setup() },
    );
    await waitFor(() => expect(result.current.mine.data).toEqual({ fields: [], values: { locker: '12' } }));
    await act(() => result.current.update.mutateAsync({ locker: '14' }));
    expect(weldhr.meUpdateCustomFields).toHaveBeenCalledWith({ locker: '14' });
    await act(() => result.current.upload.mutateAsync({ fieldId: 'cf_1', file: FILE }));
    expect(weldhr.meUploadCustomFieldFile).toHaveBeenCalledWith('cf_1', FILE);
  });

  it('downloads a file under its own name', async () => {
    const response = { blob: () => Promise.resolve(new Blob(['x'])) };
    weldhr.customFieldFile.mockResolvedValue(response);
    weldhr.meCustomFieldFile.mockResolvedValue(response);
    Object.assign(URL, { createObjectURL: () => 'blob:file', revokeObjectURL: () => undefined });
    const names: string[] = [];
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
      names.push(this.download);
    });
    const { result } = renderHook(() => ({ hr: useDownloadHrCustomFieldFile('emp_1'), mine: useMyHrDownloadCustomFieldFile() }), {
      wrapper: setup(),
    });
    await act(() => result.current.hr.mutateAsync({ fieldId: 'cf_1', fileName: 'permit.pdf' }));
    await act(() => result.current.mine.mutateAsync({ fieldId: 'cf_1', fileName: 'mine.pdf' }));
    expect(weldhr.customFieldFile).toHaveBeenCalledWith('emp_1', 'cf_1');
    expect(names).toEqual(['permit.pdf', 'mine.pdf']);
    click.mockRestore();
  });
});
