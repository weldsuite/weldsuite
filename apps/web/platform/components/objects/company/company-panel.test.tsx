import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MessagesSquare, StickyNote } from 'lucide-react';
import { I18nProvider } from '@weldsuite/i18n/provider';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const env = vi.hoisted(() => ({ company: undefined as unknown, hidden: {} as Record<string, boolean> }));
const mutation = vi.hoisted(() => () => ({ mutate: vi.fn(), mutateAsync: vi.fn(), isPending: false }));
vi.mock('./use-company-data', async (original) => ({
  ...(await original<object>()),
  useCompany: () => ({ data: env.company ? { data: env.company } : undefined, isLoading: !env.company, isError: false }),
  useCompanyPeople: () => ({ data: { data: [] } }),
  useCompanyChannel: () => ({ data: undefined }),
  useUpdateCompany: mutation,
  useArchiveCompany: mutation,
  useUnarchiveCompany: mutation,
  useDeleteCompany: mutation,
}));
vi.mock('./use-company-tab-list', () => {
  const tabs = [
    { id: 'overview', label: 'Details', icon: StickyNote, required: true, defaultVisibleInPanel: true },
    { id: 'notes', label: 'Notes', icon: StickyNote, defaultVisibleInPanel: true },
  ];
  return { useCompanyTabList: () => tabs };
});
vi.mock('./company-chat', () => ({ CompanyChat: () => null }));
vi.mock('./use-company-delete-guard', () => ({ useCompanyDeleteGuard: () => ({ confirmDelete: vi.fn(), dialog: null }) }));
vi.mock('./use-kvk-refresh', () => ({ useKvkRefresh: () => ({ available: false, refresh: vi.fn(), dialog: null }) }));
vi.mock('@/lib/crm/company-logo', () => ({ logoDomainForCompany: () => undefined, useCompanyLogo: () => undefined }));
vi.mock('@/app/weldsign/start/send-for-signature-item', () => ({ SendForSignatureItem: () => null }));
vi.mock('@/hooks/queries/use-settings-queries', () => ({
  useGridViewSettings: () => ({ data: { columnVisibility: env.hidden, columnWidths: {} }, isLoading: false }),
  useUpdateGridView: () => ({ mutate: vi.fn() }),
}));
vi.mock('@/components/objects/_shared/notes-tab', () => ({ NotesTab: () => <p>The notes</p> }));
// The details are a row per field: only that they are there matters here.
vi.mock('@/hooks/queries/use-weldcrm-customer-statuses', () => ({ useCustomerStatusOptions: () => ({ options: [] }) }));
vi.mock('@/components/objects/_shared/crm-field-options', () => ({ useLifecycleStageOptions: () => [], useLanguageOptions: () => [] }));
vi.mock('@/components/objects/_shared/property-row', () => ({
  isPhoneNumber: () => false,
  PropertyRow: ({ label }: { label: string }) => <p>{label}</p>,
  MemberPropertyRow: () => null,
  StatusPropertyRow: () => null,
  TagsPropertyRow: () => null,
}));
vi.mock('@/components/objects/_shared/select-property-row', () => ({ SelectPropertyRow: () => null }));
vi.mock('@/components/objects/_shared/address-property-row', () => ({ AddressPropertyRow: () => null }));
vi.mock('@/components/custom-fields/custom-fields-sidebar-section', () => ({ CustomFieldsSidebarSection: () => null }));
vi.mock('@/components/objects/editable-entity-avatar', () => ({ EditableEntityAvatar: () => null }));

import { CompanyPanel, type CompanyPanelProps } from './company-panel';

const conversations = [{ id: 'conversations', label: 'Conversations', icon: MessagesSquare, content: <p>The conversations</p> }];

function mount(props: Partial<CompanyPanelProps> = {}) {
  render(
    <I18nProvider initialLanguage="en">
      <QueryClientProvider client={new QueryClient()}>
        <CompanyPanel id="com_1" isOpen mode="panel" onClose={vi.fn()} {...props} />
      </QueryClientProvider>
    </I18nProvider>,
  );
}
const open = (tab: string) => userEvent.click(screen.getByRole('tab', { name: tab }));

describe('a tab a page adds to the company panel', () => {
  beforeEach(() => {
    env.company = { id: 'com_1', name: 'Acme', displayName: 'Acme', tags: [] };
    env.hidden = {};
  });

  it("comes after the company's own and shows the page's content", async () => {
    mount({ extraTabs: conversations });
    expect(screen.getByText('Website')).toBeTruthy();
    expect(screen.queryByText('The conversations')).toBeNull();
    await open('Conversations');
    expect(screen.getByText('The conversations')).toBeTruthy();
    expect(screen.queryByText('Website')).toBeNull();
    await open('Notes');
    expect(screen.getByText('The notes')).toBeTruthy();
    expect(screen.queryByText('The conversations')).toBeNull();
  });

  it('can be the one it opens on', () => {
    mount({ extraTabs: conversations, initialTab: 'conversations' });
    expect(screen.getByText('The conversations')).toBeTruthy();
  });

  it('opens on the details for a tab that is not there', () => {
    mount({ initialTab: 'conversations' });
    expect(screen.getByText('Website')).toBeTruthy();
    expect(screen.queryByRole('tab', { name: 'Conversations' })).toBeNull();
  });

  it('opens on the details for a tab the person has hidden', () => {
    env.hidden = { notes: false };
    mount({ extraTabs: conversations, initialTab: 'notes' });
    expect(screen.getByText('Website')).toBeTruthy();
    expect(screen.queryByText('The notes')).toBeNull();
  });

  it('waits for the company', () => {
    env.company = undefined;
    mount({ extraTabs: conversations, initialTab: 'conversations' });
    expect(screen.queryByText('The conversations')).toBeNull();
  });
});
