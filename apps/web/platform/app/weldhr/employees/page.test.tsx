/** The employee list with custom fields, over the real hooks and API client: only HTTP is faked. */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { toast } from 'sonner';
import type { ClientApi } from '@weldsuite/app-api-client';
import type { HrCustomField } from '@weldsuite/app-api-client/domains/weldhr';
import { createWeldHrApi } from '@weldsuite/app-api-client/domains/weldhr';
import { renderWithProviders } from '@/app/weldbooks/fixed-assets/test-utils';
import { latest } from '@/components/panel-entity-list-test-mock';
import WeldHrEmployeesPage from './page';

const http = vi.hoisted(() => ({ get: vi.fn(), put: vi.fn() }));

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock('@weldsuite/permissions/react', () => ({ usePermissions: () => ({ can: () => true }) }));
vi.mock('@/contexts/breadcrumb-context', () => ({ useBreadcrumbs: () => undefined }));
vi.mock('@/hooks/use-create-intent', () => ({ useCreateIntent: () => undefined }));
vi.mock('@/components/object-panel', () => ({
  useObjectPanel: () => ({ open: vi.fn() }),
  useObjectPanelUrlSync: () => undefined,
}));
vi.mock('./components/create-employee-dialog', () => ({ CreateEmployeeDialog: () => null }));
vi.mock('@/components/panel-entity-list', () => import('@/components/panel-entity-list-test-mock'));
vi.mock('@/lib/api/use-app-api', () => ({
  useAppApi: () => ({ weldhr: createWeldHrApi(http as unknown as ClientApi) }),
  useAppApiClient: () => ({ getClient: () => Promise.resolve(http) }),
}));

function field(name: string, fieldType: HrCustomField['fieldType'], extra: Partial<HrCustomField> = {}): HrCustomField {
  const slug = name.toLowerCase().replaceAll(' ', '_');
  return {
    id: `cf_${slug}`,
    name,
    slug,
    description: null,
    fieldType,
    options: null,
    config: {},
    required: false,
    group: null,
    sortOrder: 0,
    archived: false,
    access: { manager: 'none', employee: 'none', others: 'none' },
    ...extra,
  };
}

const FIELDS = [
  field('Shirt size', 'single_select', {
    options: [
      { label: 'Large', value: 'l' },
      { label: 'Extra large', value: 'xl' },
    ],
  }),
  field('Bike lease', 'boolean'),
  field('Shoe size', 'number'),
  field('Medical check', 'date'),
  field('Buddy', 'user_ref'),
  field('Locker', 'text'),
  field('Permit', 'file'),
  field('Old field', 'text', { archived: true }),
];

const EMPLOYEE = {
  id: 'emp_1',
  firstName: 'Sanne',
  lastName: 'de Vries',
  email: 'sanne@acme.example',
  status: 'active',
  employmentType: 'full_time',
  customFields: { shirt_size: 'xl', buddy: 'user_2' },
  customFieldPeople: { user_2: 'Jonas Weber' },
};

/** jsdom's Blob has no `text()`. */
function readText(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error('The blob could not be read'));
    reader.readAsText(blob);
  });
}

let columnVisibility: Record<string, boolean>;

/** Every employee request, as its query. */
const employeeQueries = () =>
  http.get.mock.calls
    .map(([path]) => String(path))
    .filter((path) => path.startsWith('/weldhr/employees'))
    .map((path) => new URL(path, 'http://x').searchParams);

describe('WeldHrEmployeesPage, custom fields', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    columnVisibility = {};
    http.put.mockImplementation((_path: string, body: { columnVisibility: Record<string, boolean> }) => {
      columnVisibility = body.columnVisibility;
      return Promise.resolve({ data: body });
    });
    http.get.mockImplementation((path: string) => {
      if (path.startsWith('/weldhr/employees')) {
        return Promise.resolve({ data: [EMPLOYEE], pagination: { totalCount: 1, hasMore: false, cursor: null } });
      }
      if (path === '/weldhr/custom-fields') return Promise.resolve({ data: FIELDS });
      if (path.startsWith('/grid-views/')) return Promise.resolve({ data: { columnVisibility, columnWidths: {} } });
      if (path === '/team-members') {
        return Promise.resolve({ data: [{ userId: 'user_2', name: 'Jonas Weber', email: 'jonas@acme.example' }] });
      }
      return Promise.resolve({ data: [] });
    });
  });

  it('adds a column when it is picked, and remembers it', async () => {
    renderWithProviders(<WeldHrEmployeesPage />);
    const row = await screen.findByTestId('row-emp_1');
    expect(within(row).queryByText('Extra large')).not.toBeInTheDocument();

    await userEvent.click(await screen.findByRole('button', { name: 'Columns' }));
    // An archived field is not on offer.
    expect(screen.queryByRole('menuitemcheckbox', { name: 'Old field' })).not.toBeInTheDocument();
    await userEvent.click(await screen.findByRole('menuitemcheckbox', { name: 'Shirt size' }));

    expect(await screen.findByText('Extra large')).toBeInTheDocument();
    expect(http.put).toHaveBeenCalledWith('/grid-views/weldhr-employees', {
      columnVisibility: { shirt_size: true },
      columnWidths: {},
    });
    await waitFor(() => expect(screen.getByRole('menuitemcheckbox', { name: 'Shirt size' })).toBeChecked());
  });

  it('shows a person by name, and a dash for nothing', async () => {
    columnVisibility = { buddy: true, locker: true };
    renderWithProviders(<WeldHrEmployeesPage />);
    expect(await screen.findByText('Jonas Weber')).toBeInTheDocument();
    const locker = screen.getByTestId('row-emp_1').querySelector('[data-column="custom:locker"]');
    expect(locker).toHaveTextContent('—');
  });

  it('asks the server for the employees a filter matches', async () => {
    renderWithProviders(<WeldHrEmployeesPage />);
    fireEvent.click(await screen.findByRole('button', { name: /shirt_size=xl/ }));
    await waitFor(() => expect(employeeQueries().at(-1)?.getAll('customFilter')).toEqual(['shirt_size:xl']));
  });

  it('offers per type the conditions the server can answer, and none for files', async () => {
    renderWithProviders(<WeldHrEmployeesPage />);
    await waitFor(() => expect(latest.filters?.length).toBeGreaterThan(1));
    const operators = Object.fromEntries((latest.filters ?? []).map((config) => [config.label, config.operators]));
    expect(operators).toMatchObject({
      'Shirt size': ['is'],
      'Shoe size': ['equals'],
      'Medical check': ['is'],
      Buddy: ['is'],
      Locker: ['contains'],
    });
    expect(Object.keys(operators)).not.toContain('Permit');
    expect(Object.keys(operators)).not.toContain('Old field');
  });

  it('exports every page as a CSV file', async () => {
    const createObjectURL = vi.fn((_blob: Blob) => 'blob:csv');
    Object.assign(URL, { createObjectURL, revokeObjectURL: vi.fn() });
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);
    renderWithProviders(<WeldHrEmployeesPage />);
    await screen.findByRole('button', { name: 'Columns' });
    http.get.mockImplementation((path: string) => {
      const second = path.includes('cursor=next');
      return Promise.resolve({
        data: [second ? { ...EMPLOYEE, id: 'emp_2', firstName: 'Jonas' } : EMPLOYEE],
        pagination: { totalCount: 2, hasMore: !second, cursor: second ? null : 'next' },
      });
    });
    await userEvent.click(screen.getByRole('button', { name: 'Export' }));
    await waitFor(() => expect(click).toHaveBeenCalledTimes(1));
    const csv = await readText(createObjectURL.mock.calls[0]?.[0] as Blob);
    expect(csv).toContain('Shirt size');
    expect(csv).toContain('Sanne');
    expect(csv).toContain('Jonas');
    expect(csv).toContain('Extra large');
    expect((click.mock.instances[0] as unknown as HTMLAnchorElement).download).toMatch(/\.csv$/);
    click.mockRestore();
  });

  it('says so when the export fails', async () => {
    renderWithProviders(<WeldHrEmployeesPage />);
    await screen.findByRole('button', { name: 'Columns' });
    http.get.mockRejectedValue(new Error('The server is away'));
    await userEvent.click(screen.getByRole('button', { name: 'Export' }));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('The server is away'));
  });
});
