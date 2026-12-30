import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { en } from '@weldsuite/i18n/locales/en';
import type { SignEnvelopeSummary, SignTemplateSummary } from '@weldsuite/app-api-client/schemas/weldsign';
import WeldSignHome from './page';

const state = vi.hoisted(() => ({
  canCreate: true,
  envelopes: [] as unknown[],
  templates: [] as SignTemplateSummary[],
  folders: [] as string[],
  push: vi.fn(),
  create: vi.fn(),
}));

vi.mock('@/hooks/use-create-intent', () => ({ useCreateIntent: () => undefined }));
vi.mock('@/lib/i18n/provider', async () => {
  const { en: english } = await import('@weldsuite/i18n/locales/en');
  const { interpolate } = await import('@weldsuite/i18n/provider');
  const { plural } = await import('@weldsuite/i18n/plural');
  return { useI18n: () => ({ t: english, language: 'en', format: interpolate, plural: (count: number, forms: Parameters<typeof plural>[1]) => plural(count, forms, 'en') }) };
});
vi.mock('@weldsuite/permissions/react', () => ({ useCan: () => state.canCreate }));
vi.mock('@/lib/router', () => ({ useRouter: () => ({ push: state.push }) }));
vi.mock('@weldsuite/ui/components/confirm-dialog', () => ({ ConfirmDialog: () => null }));
vi.mock('@/hooks/queries/use-weldsign-queries', () => ({
  useSignEnvelopes: (folder: string) => {
    state.folders.push(folder);
    return { envelopes: state.envelopes, isLoading: false, error: null, hasNextPage: false, isFetchingNextPage: false, fetchNextPage: vi.fn() };
  },
  useSignTemplates: (_search: string, enabled = true) => ({
    templates: enabled ? state.templates : [],
    isLoading: false,
    isError: false,
    hasNextPage: false,
    isFetchingNextPage: false,
    fetchNextPage: vi.fn(),
  }),
  useCreateSignEnvelope: () => ({ mutateAsync: state.create }),
  useDeleteSignEnvelope: () => ({ mutateAsync: vi.fn() }),
}));

vi.mock('@/hooks/queries/use-team-queries', () => ({
  useAllTeamMembers: () => ({ data: [{ userId: 'user_1', name: 'Gert', email: 'gert@example.com' }] }),
}));

// The real list needs the whole app shell; this stand-in renders what the page hands it.
vi.mock('@/components/panel-entity-list', () => ({
  PanelEntityList: (props: {
    items: { id: string }[];
    columns: { id: string; render: (item: never) => ReactNode }[];
    filters?: { field: string; label: string }[];
    onFiltersChange?: (filters: { id: string; field: string; operator: string; value: string }[]) => void;
    leftActionButtons?: ReactNode;
    actionButtons?: ReactNode;
    createButton?: { label: string; onClick: () => void };
    emptyState: { title: string; description?: string; action?: { label: string; onClick: () => void } };
  }) => (
    <div>
      {props.filters?.map((filter) => (
        <span key={filter.field} data-testid="filter-field">{filter.label}</span>
      ))}
      <button onClick={() => props.onFiltersChange?.([{ id: 'f1', field: 'status', operator: 'is', value: 'completed' }])}>Only completed</button>
      {props.leftActionButtons}
      {props.actionButtons}
      {props.createButton && <button onClick={props.createButton.onClick}>{props.createButton.label}</button>}
      {props.items.length === 0 && (
        <div data-testid="empty">
          <p>{props.emptyState.title}</p>
          <p>{props.emptyState.description}</p>
          {props.emptyState.action && <button onClick={props.emptyState.action.onClick}>{props.emptyState.action.label}</button>}
        </div>
      )}
      {props.items.map((item) => (
        <div key={item.id} data-testid="row">
          {props.columns.map((col) => (
            <span key={col.id}>{col.render(item as never)}</span>
          ))}
        </div>
      ))}
    </div>
  ),
}));

const th = en.weldsign.home;

function envelope(overrides: Partial<SignEnvelopeSummary> = {}): SignEnvelopeSummary {
  return {
    id: 'sgn_1',
    kind: 'envelope',
    title: 'Service agreement',
    status: 'draft',
    senderUserId: 'user_1',
    senderName: 'Gert',
    documentCount: 2,
    recipients: { signers: 3, signed: 0, cc: 1 },
    recipientPreview: ['Ann', 'Bob', 'Carl'],
    sentAt: null,
    completedAt: null,
    expiresAt: null,
    createdAt: '2026-10-24T10:00:00.000Z',
    updatedAt: '2026-10-24T10:00:00.000Z',
    ...overrides,
  };
}

function template(overrides: Partial<SignTemplateSummary> = {}): SignTemplateSummary {
  return {
    id: 'sgt_1',
    title: 'Non-disclosure agreement',
    documentCount: 1,
    roles: [{ id: 'sgr_1', roleName: 'Client', role: 'signer' }],
    createdByName: 'Gert',
    createdAt: '2026-10-24T10:00:00.000Z',
    updatedAt: '2026-10-24T10:00:00.000Z',
    ...overrides,
  };
}

describe('WeldSign home', () => {
  beforeEach(() => {
    state.canCreate = true;
    state.envelopes = [];
    state.templates = [];
    state.folders = [];
    state.push.mockReset();
    state.create.mockReset();
  });

  it('shows the empty state', () => {
    render(<WeldSignHome />);
    expect(screen.getByText(th.emptyTitle)).toBeTruthy();
  });

  it('lists requests with their status, recipients and document count', () => {
    state.envelopes = [envelope()];
    render(<WeldSignHome />);
    expect(screen.getByText('Service agreement')).toBeTruthy();
    expect(screen.getByText(en.weldsign.status.draft)).toBeTruthy();
    expect(screen.getByText('Ann, Bob, Carl')).toBeTruthy();
    expect(screen.getByText('+1 more')).toBeTruthy();
    expect(screen.getByText('2 PDFs')).toBeTruthy();
  });

  it('lists every request on the home page', () => {
    render(<WeldSignHome />);
    expect(state.folders.at(-1)).toBe('all');
  });

  it('asks the server for the folder of the page', () => {
    render(<WeldSignHome folder="action_required" />);
    expect(state.folders.at(-1)).toBe('action_required');
  });

  it('has no tabs: the folders are pages in the sidebar', () => {
    render(<WeldSignHome />);
    expect(screen.queryByRole('tab')).toBeNull();
  });

  it('filters on status, sender and last update, without a status where a page has only one', () => {
    const fields = () => screen.getAllByTestId('filter-field').map((field) => field.textContent);
    const { unmount } = render(<WeldSignHome />);
    expect(fields()).toEqual([th.table.status, th.filterSender, th.table.updated]);
    unmount();
    render(<WeldSignHome folder="drafts" />);
    expect(fields()).toEqual([th.filterSender, th.table.updated]);
  });

  it('shows only the requests a filter matches, from the folder that holds them', () => {
    state.envelopes = [envelope(), envelope({ id: 'sgn_2', title: 'Office lease', status: 'completed' })];
    render(<WeldSignHome />);
    fireEvent.click(screen.getByRole('button', { name: 'Only completed' }));
    expect(screen.getByText('Office lease')).toBeTruthy();
    expect(screen.queryByText('Service agreement')).toBeNull();
    expect(state.folders.at(-1)).toBe('completed');
  });

  it('has a "Group by" menu', () => {
    render(<WeldSignHome />);
    expect(screen.getByRole('button', { name: th.groupBy.label })).toBeTruthy();
  });

  it.each(['action_required', 'drafts', 'in_progress', 'completed', 'closed'] as const)(
    'explains an empty %s page, without offering to create a request',
    (folder) => {
      render(<WeldSignHome folder={folder} />);
      expect(screen.getByText(th.folderEmpty[folder].title)).toBeTruthy();
      expect(screen.getByText(th.folderEmpty[folder].description)).toBeTruthy();
      expect(screen.queryByText(th.emptyTitle)).toBeNull();
      // The only "New request" button left is the one in the toolbar, none in the empty state.
      expect(screen.getAllByRole('button', { name: th.newRequest })).toHaveLength(1);
    },
  );

  it('offers a new request in the empty state of the home page', () => {
    render(<WeldSignHome />);
    expect(screen.getAllByRole('button', { name: th.newRequest })).toHaveLength(2);
  });

  it('creates a draft and opens it', async () => {
    state.create.mockResolvedValue({ id: 'sgn_new' });
    render(<WeldSignHome />);
    fireEvent.click(screen.getAllByRole('button', { name: th.newRequest })[0]!);
    await waitFor(() => expect(state.push).toHaveBeenCalledWith('/weldsign/sgn_new'));
    expect(state.create).toHaveBeenCalledWith({ title: th.untitled });
  });

  it('hides "New request" without sign_envelopes:create', () => {
    state.canCreate = false;
    render(<WeldSignHome />);
    expect(screen.queryByRole('button', { name: th.newRequest })).toBeNull();
  });
});

describe('WeldSign home: from template', () => {
  const tp = en.weldsign.templates.picker;

  beforeEach(() => {
    state.canCreate = true;
    state.envelopes = [];
    state.templates = [];
  });

  it('offers "From template" next to "New request" when the workspace has templates', () => {
    state.templates = [template()];
    render(<WeldSignHome />);
    expect(screen.getByRole('button', { name: tp.action })).toBeTruthy();
    expect(screen.getAllByRole('button', { name: th.newRequest }).length).toBeGreaterThan(0);
  });

  it('hides it when there are no templates', () => {
    render(<WeldSignHome />);
    expect(screen.queryByRole('button', { name: tp.action })).toBeNull();
  });

  it('hides it without the rights to read templates and make requests', () => {
    state.canCreate = false;
    state.templates = [template()];
    render(<WeldSignHome />);
    expect(screen.queryByRole('button', { name: tp.action })).toBeNull();
  });

  it('opens a picker with the templates and their roles', () => {
    state.templates = [template(), template({ id: 'sgt_2', title: 'Employment contract', roles: [{ id: 'sgr_2', roleName: 'Employee', role: 'signer' }] })];
    render(<WeldSignHome />);
    fireEvent.click(screen.getByRole('button', { name: tp.action }));
    expect(screen.getByRole('dialog', { name: tp.title })).toBeTruthy();
    expect(screen.getByText('Non-disclosure agreement')).toBeTruthy();
    expect(screen.getByText('Employment contract')).toBeTruthy();
    expect(screen.getByText('Employee')).toBeTruthy();
  });
});
