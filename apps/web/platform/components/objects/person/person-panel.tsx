/**
 * Person object panel — full-fat version mirroring the legacy customer /
 * contact panel.
 *
 * Layout:
 *   - Header: avatar / displayName / inline actions (email, phone, kebab)
 *   - Tab strip with the same 11 tabs the customer panel uses, plus a
 *     "Companies" tab in place of "Contacts" since People sit on the other
 *     side of the affiliation relationship.
 *   - Details body: a vertical list of `PropertyRow`s with the same icon +
 *     label + inline-editable value affordance as the customer panel.
 *   - All 11 tabs are wired: Details, Activity, Companies, Emails, Calls,
 *     Deals, Notes, Meetings, Tasks, Files, Audit Log.
 *   - Sidebar: person chat (locked-open in fullscreen).
 */

import { Fragment, useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import {
  Archive,
  Briefcase,
  Bookmark,
  ExternalLink,
  SquareArrowOutUpRight,
  EllipsisVertical,
  Languages,
  Mail,
  MapPin,
  Phone,
  Smile,
  StickyNote,
  Tag,
  Trash2,
  Unlink,
  User,
  UserPlus,
} from 'lucide-react';
import { toast } from 'sonner';
import { useTranslations } from '@weldsuite/i18n/client';
import { getTranslations } from '@/lib/i18n';
import { Button } from '@weldsuite/ui/components/button';
import { EntityDetailView } from '@weldsuite/ui/components/entity-detail-view';
import {
  ObjectPanelTabs,
  useObjectPanel,
  useObjectPanelNavigationReporter,
  useObjectPanelShell,
  useObjectPanelTabConfig,
  type ObjectPanelComponentProps,
  type ObjectPanelTabDescriptor,
} from '@/components/object-panel';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@weldsuite/ui/components/dropdown-menu';
import { Tooltip, TooltipContent, TooltipTrigger } from '@weldsuite/ui/components/tooltip';
import { Avatar, AvatarFallback, AvatarImage } from '@weldsuite/ui/components/avatar';
import { EditableEntityAvatar } from '@/components/objects/editable-entity-avatar';
import { CrmRecordLoadFailed } from '@/components/objects/_shared/crm-record-load-failed';
import { ConfigureTabsSubmenu } from '@/components/objects/_shared/configure-tabs-submenu';
import { SendForSignatureItem } from '@/app/weldsign/start/send-for-signature-item';
import { useComposeSafe } from '@/contexts/compose-context';
import {
  PropertyRow,
  isPhoneNumber,
  MemberPropertyRow,
  StatusPropertyRow,
  TagsPropertyRow,
} from '@/components/objects/_shared/property-row';
import { useCustomerStatusOptions } from '@/hooks/queries/use-weldcrm-customer-statuses';
import { collectKnownTags } from '@/components/objects/_shared/known-tags';
import { ArchivedRecordBanner } from '@/components/objects/_shared/archived-record-banner';
import { SelectPropertyRow } from '@/components/objects/_shared/select-property-row';
import { AddressPropertyRow } from '@/components/objects/_shared/address-property-row';
import { ConfirmDialog } from '@weldsuite/ui/components/confirm-dialog';
import { useLifecycleStageOptions, useLanguageOptions } from '@/components/objects/_shared/crm-field-options';
import { NotesTab } from '@/components/objects/_shared/notes-tab';
import { ActivityTab } from '@/components/objects/_shared/activity-tab';
import { DealsTab } from '@/components/objects/_shared/deals-tab';
import { CallsTab } from '@/components/objects/_shared/calls-tab';
import { MeetingsTab } from '@/components/objects/_shared/meetings-tab';
import { TasksTab } from '@/components/objects/_shared/tasks-tab';
import { FilesTab } from '@/components/objects/_shared/files-tab';
import { AuditTab } from '@/components/objects/_shared/audit-tab';
import { FormsTab } from '@/components/objects/_shared/forms-tab';
import { EmailsTab } from '@/components/objects/_shared/emails-tab';
import { CustomFieldsSidebarSection } from '@/components/custom-fields/custom-fields-sidebar-section';
import { EntityList, type ActiveFilter, type FilterConfig } from '@/components/entity-list';
import { applySelectFilters } from '@/lib/list-filters';
import {
  CompaniesIllustration,
  TAB_EMPTY_STATE_TABLE_CLASS,
  tabBodyClassName,
} from '@/components/objects/_shared/tab-empty-state';
import {
  LinkedRecordRow,
  LinkedRecordStatus,
  linkedRecordHeaderColumns,
} from '@/components/objects/_shared/linked-record-row';
import { TabListScope } from '@/components/objects/_shared/tab-list-row';
import { useUnlinkPersonFromCompany } from '@/hooks/queries/use-person-companies-queries';
import {
  personKeys,
  usePerson,
  usePersonChannel,
  usePersonCompanies,
  useUpdatePerson,
  useDeletePerson,
  useAddPersonToCrm,
  useArchivePerson,
  useUnarchivePerson,
} from './use-person-data';
import { LinkCompanyPopover } from './link-company-popover';
import { PersonChat } from './person-chat';
import { WebsiteActivityCard } from './website-activity-card';
import { CrmMarketingCard } from '@/app/weldbound/components/crm-marketing-card';
import { PersonUsageTab } from './person-usage-tab';
import { type PersonTab } from './person-tabs';
import { usePersonTabList } from './use-person-tab-list';
import { CrmFinanceTab } from '@/components/objects/_shared/crm-finance-tab';
import type { Person } from '@weldsuite/core-api-client/schemas/people';

const PERSON_PANEL_WIDTH = 400;

/**
 * A tab a page that shows the person puts in front of the person's own tabs,
 * such as WeldDesk's Ticket tab for the conversation beside it. Always shown
 * and opened first; it isn't in the "Configure tabs" list.
 */
export interface PersonPanelExtraTab {
  id: string;
  label: string;
  icon: ObjectPanelTabDescriptor['icon'];
  content: ReactNode;
}

export interface PersonPanelProps extends ObjectPanelComponentProps {
  extraTabs?: readonly PersonPanelExtraTab[];
}

// ─── Header ────────────────────────────────────────────────────────────────

function personInitial(person?: Person): string {
  if (!person) return '#';
  const first = person.firstName?.trim()?.[0];
  if (first) return first.toUpperCase();
  const display = person.displayName?.trim()?.[0];
  if (display) return display.toUpperCase();
  const email = person.email?.trim()?.[0];
  return (email ?? '#').toUpperCase();
}

export function PersonAvatar({ person, onUpload }: Readonly<{ person?: Person; onUpload?: (url: string) => void }>) {
  if (!person) return <div className="size-[22px] rounded-[32%] bg-muted animate-pulse" />;
  const initial = personInitial(person);
  // Treat empty strings as "no avatar" so the fallback initial renders. No
  // Gravatar lookup: it would send the email address outside the EU.
  const src = person.avatarUrl && person.avatarUrl.length > 0 ? person.avatarUrl : undefined;
  if (onUpload) {
    return (
      <EditableEntityAvatar
        src={src}
        initial={initial}
        onUploaded={onUpload}
        entityType="person-avatar"
        entityId={person.id}
      />
    );
  }
  return (
    <Avatar className="size-[22px]">
      {src && <AvatarImage src={src} className="object-cover" />}
      <AvatarFallback className="bg-muted text-[10px] font-medium">
        {initial}
      </AvatarFallback>
    </Avatar>
  );
}

function PersonTitle({ person }: Readonly<{ person?: Person }>) {
  if (!person) return <div className="h-4 w-32 rounded bg-muted animate-pulse" />;
  return (
    <span className="block text-[15px] font-medium leading-6 text-foreground truncate">
      {person.displayName}
    </span>
  );
}

type TabConfigEntry = {
  id: PersonTab['id'];
  label: string;
  required?: boolean;
  defaultVisible: boolean;
};

/** The header actions of a person: add to CRM, email, call and the kebab menu. */
export function PersonActions({
  person,
  onDelete,
  onArchiveToggle,
  tabFields,
  isTabVisible,
  onToggleTab,
  onResetTabs,
}: Readonly<{
  person?: Person;
  onDelete: () => void;
  onArchiveToggle: () => void;
  tabFields: TabConfigEntry[];
  isTabVisible: (id: string) => boolean;
  onToggleTab: (id: string) => void;
  onResetTabs: () => void;
}>) {
  const st = useTranslations();
  const compose = useComposeSafe();
  const addToCrm = useAddPersonToCrm();
  const t = getTranslations('crm');
  if (!person) return null;
  const phone = person.directPhone || person.mobilePhone;

  const handleCompose = () => {
    if (!person.email) return;
    if (compose) {
      compose.openCompose({ to: person.email });
      return;
    }
    window.location.href = `mailto:${person.email}`;
  };

  const handleAddToCrm = () => {
    addToCrm.mutate(person.id, {
      onSuccess: () => toast.success(t.personPanel.addedToCrm),
      onError: (err: unknown) =>
        toast.error(err instanceof Error ? err.message : t.personPanel.addToCrmFailed),
    });
  };
  // Same 28px icon buttons as the shell's Expand / Close, returned as a
  // fragment so the shell's own spacing applies between every header button.
  return (
    <>
      {!person.inCrm && (
        <Button
          variant="outline"
          size="sm"
          className="h-7 gap-1.5 text-xs"
          onClick={handleAddToCrm}
          disabled={addToCrm.isPending}
        >
          <UserPlus className="h-3.5 w-3.5" />
          {t.personPanel.addToCrm}
        </Button>
      )}
      {person.email && (
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              variant="ghost"
              size="icon-sm"
              className="size-7"
              onClick={handleCompose}
              aria-label={st('sweep.entities.composeEmail')}
            >
              <Mail className="size-4 text-muted-foreground" />
            </Button>
          </TooltipTrigger>
          <TooltipContent>{st('sweep.entities.composeEmail')}</TooltipContent>
        </Tooltip>
      )}
      {phone && isPhoneNumber(phone) && (
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              variant="ghost"
              size="icon-sm"
              className="size-7"
              onClick={() => { window.location.href = `tel:${phone}`; }}
              aria-label={st('sweep.entities.call')}
            >
              <Phone className="size-4 text-muted-foreground" />
            </Button>
          </TooltipTrigger>
          <TooltipContent>{st('sweep.entities.call')}</TooltipContent>
        </Tooltip>
      )}
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            variant="ghost"
            size="icon-sm"
            className="size-7 data-[state=open]:bg-accent dark:data-[state=open]:bg-accent/50"
            aria-label={st('sweep.entities.moreActions')}
          >
            <EllipsisVertical className="size-4 text-muted-foreground" />
          </Button>
        </DropdownMenuTrigger>
        {/* Stock shadcn menu: default width, default icon sizing, stock destructive item. */}
        <DropdownMenuContent align="end">
          <SendForSignatureItem source={{ entityType: 'person', id: person.id, name: person.displayName }} />
          <ConfigureTabsSubmenu
            tabs={tabFields}
            isTabVisible={isTabVisible}
            onToggleTab={onToggleTab}
            onResetTabs={onResetTabs}
          />
          <DropdownMenuSeparator />
          <DropdownMenuItem onClick={onArchiveToggle}>
            <Archive />
            {person.archivedAt ? st('sweep.entities.unarchive') : st('sweep.entities.archive')}
          </DropdownMenuItem>
          <DropdownMenuItem variant="destructive" onClick={onDelete}>
            <Trash2 />
            {st('sweep.entities.delete')}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </>
  );
}

// ─── Tab bar ───────────────────────────────────────────────────────────────

function PersonPanelTabsBar({
  activeTab,
  setActiveTab,
  companyCount,
  isTabVisible,
  extraTabs,
  tabList,
}: Readonly<{
  activeTab: string;
  setActiveTab: (id: string) => void;
  tabList: readonly PersonTab[];
  companyCount: number;
  isTabVisible: (id: string) => boolean;
  extraTabs?: readonly PersonPanelExtraTab[];
}>) {
  const tabs = useMemo(
    () => [
      ...(extraTabs ?? []).map((t) => ({ id: t.id, label: t.label, icon: t.icon })),
      ...tabList.filter((t) => isTabVisible(t.id)).map((t) => ({
        id: t.id,
        label: t.label,
        icon: t.icon,
        count: t.id === 'companies' ? companyCount : undefined,
      })),
    ],
    [extraTabs, isTabVisible, companyCount, tabList],
  );

  return <ObjectPanelTabs tabs={tabs} activeTab={activeTab} onChange={setActiveTab} />;
}

// ─── Details body ──────────────────────────────────────────────────────────

function PersonDetailsTab({
  person,
  onUpdateField,
  onUpdateFieldAsync,
}: Readonly<{
  person: Person;
  onUpdateField: (patch: Record<string, unknown>) => void;
  onUpdateFieldAsync: (patch: Record<string, unknown>) => Promise<void>;
}>) {
  const st = useTranslations();
  const queryClient = useQueryClient();
  const { options: statusOptions } = useCustomerStatusOptions();
  const lifecycleOptions = useLifecycleStageOptions();
  const languageOptions = useLanguageOptions();
  return (
    <div className="p-4 space-y-1">
      <PropertyRow
        icon={Bookmark}
        label={st('sweep.entities.fieldFirstName')}
        value={person.firstName}
        maxLength={100}
        onSave={(v) => onUpdateField({ firstName: v })}
      />
      <PropertyRow
        icon={Bookmark}
        label={st('sweep.entities.fieldLastName')}
        value={person.lastName}
        maxLength={100}
        onSave={(v) => onUpdateField({ lastName: v })}
      />
      <PropertyRow
        icon={Briefcase}
        label={st('sweep.entities.fieldTitle')}
        value={person.title}
        onSave={(v) => onUpdateField({ title: v })}
      />
      <PropertyRow
        icon={Briefcase}
        label={st('sweep.entities.fieldDepartment')}
        value={person.department}
        onSave={(v) => onUpdateField({ department: v })}
      />
      <PropertyRow
        icon={StickyNote}
        label={st('sweep.entities.fieldNotes')}
        value={person.notes}
        onSave={(v) => onUpdateField({ notes: v })}
      />
      <PropertyRow
        icon={Mail}
        label={st('sweep.entities.fieldEmail')}
        type="email"
        value={person.email}
        onSave={(v) => onUpdateField({ email: v ?? '' })}
      />
      <PropertyRow
        icon={Phone}
        label={st('sweep.entities.fieldPhone')}
        type="phone"
        value={person.directPhone}
        onSave={(v) => onUpdateField({ directPhone: v })}
      />
      <PropertyRow
        icon={Phone}
        label={st('sweep.entities.fieldMobile')}
        type="phone"
        value={person.mobilePhone}
        onSave={(v) => onUpdateField({ mobilePhone: v })}
      />
      <MemberPropertyRow
        icon={User}
        label={st('sweep.entities.fieldOwner')}
        value={person.ownerId ?? ''}
        placeholder={st('sweep.entities.setOwnerPlaceholder')}
        onChange={(v) => onUpdateField({ ownerId: v || null })}
      />
      <MemberPropertyRow
        icon={Briefcase}
        label={st('sweep.entities.fieldManager')}
        value={person.accountManagerId ?? ''}
        placeholder={st('sweep.entities.setManagerPlaceholder')}
        onChange={(v) => onUpdateField({ accountManagerId: v || null })}
      />
      <TagsPropertyRow
        icon={Tag}
        label={st('sweep.entities.fieldTags')}
        value={person.tags}
        onChange={(next) => onUpdateField({ tags: next })}
        getSuggestions={() => collectKnownTags(queryClient, personKeys.lists())}
      />
      <StatusPropertyRow
        value={person.status}
        onChange={(v) => onUpdateField({ status: v ?? '' })}
        options={statusOptions}
      />
      <SelectPropertyRow
        icon={Smile}
        label={st('sweep.entities.fieldLifecycle')}
        value={person.lifecycleStage}
        options={lifecycleOptions}
        onChange={(v) => onUpdateField({ lifecycleStage: v })}
      />
      <SelectPropertyRow
        icon={Languages}
        label={st('sweep.entities.fieldLanguage')}
        value={person.preferredLanguage}
        options={languageOptions}
        onChange={(v) => onUpdateField({ preferredLanguage: v })}
      />
      <PropertyRow
        icon={ExternalLink}
        label={st('sweep.entities.fieldLinkedIn')}
        type="url"
        value={person.linkedinUrl}
        onSave={(v) => onUpdateField({ linkedinUrl: v })}
      />
      <AddressPropertyRow
        icon={MapPin}
        label={st('sweep.entities.fieldAddress')}
        value={person.primaryAddress as Record<string, unknown> | null | undefined}
        placeholder={st('sweep.entities.setAddressPlaceholder')}
        onSave={(next) => onUpdateFieldAsync({ primaryAddress: next })}
      />

      <CustomFieldsSidebarSection
        key={person.id}
        entityType="person"
        values={person.customFields as Record<string, unknown> | null | undefined}
        onSave={(next) => onUpdateFieldAsync({ customFields: next })}
        layout="row"
      />

      <WebsiteActivityCard personId={person.id} />
      <CrmMarketingCard personId={person.id} />
    </div>
  );
}

// ─── Companies tab ────────────────────────────────────────────────────────

type PersonCompanyRow = {
  id: string;
  companyId: string;
  role?: string | null;
  isPrimary?: boolean | null;
  endedAt?: string | null;
  company?: {
    displayName: string;
    name?: string | null;
    industry?: string | null;
    avatarUrl?: string | null;
  } | null;
};

// Search-friendly row: flattens nested company fields so EntityList's
// `searchFields` can match on name / industry without a custom applyFilters.
type PersonCompanyListItem = PersonCompanyRow & {
  name: string;
  industry: string;
};

function PersonCompaniesTab({
  personId,
  employments,
  onOpenCompany,
}: Readonly<{
  personId: string;
  employments: PersonCompanyRow[];
  onOpenCompany: (companyId: string) => void;
}>) {
  const st = useTranslations();
  const unlinkMut = useUnlinkPersonFromCompany();
  const [linkOpen, setLinkOpen] = useState(false);
  // Previous / next in the company panel step through this person's companies.
  const reportDisplayedCompanies = useObjectPanelNavigationReporter<PersonCompanyListItem>({
    type: 'company',
    getId: (pc) => pc.companyId,
  });
  const linkedIds = useMemo(
    () => new Set(employments.map((e) => e.companyId)),
    [employments],
  );

  const items = useMemo<PersonCompanyListItem[]>(
    () =>
      employments.map((pc) => ({
        ...pc,
        name: pc.company?.displayName ?? '',
        industry: pc.company?.industry ?? '',
      })),
    [employments],
  );

  const filterConfigs = useMemo<FilterConfig[]>(() => {
    const industries = [...new Set(items.map((pc) => pc.industry).filter(Boolean))].sort((a, b) =>
      a.localeCompare(b),
    );
    return [
      {
        field: 'status',
        label: st('sweep.entities.fieldStatus'),
        options: [
          { value: 'primary', label: st('sweep.entities.primary') },
          { value: 'current', label: st('sweep.entities.filterCurrent') },
          { value: 'past', label: st('sweep.entities.past') },
        ],
      },
      // Only companies that have an industry can be told apart by it.
      ...(industries.length > 0
        ? [
            {
              field: 'industry',
              label: st('sweep.entities.fieldIndustry'),
              options: industries.map((industry) => ({ value: industry, label: industry })),
            },
          ]
        : []),
    ];
  }, [items, st]);

  const applyFilters = useCallback(
    (list: PersonCompanyListItem[], filters: ActiveFilter[]) =>
      applySelectFilters(list, filters, {
        status: (pc, value) => {
          if (value === 'primary') return !!pc.isPrimary;
          return value === 'past' ? !!pc.endedAt : !pc.endedAt;
        },
        industry: (pc, value) => pc.industry === value,
      }),
    [],
  );

  const headerColumns = useMemo(
    () =>
      linkedRecordHeaderColumns({
        name: st('sweep.entities.fieldCompany'),
        secondary: st('sweep.entities.fieldIndustry'),
        role: st('sweep.entities.fieldRole'),
        status: st('sweep.entities.fieldStatus'),
      }),
    [st],
  );

  const renderRow = useCallback(
    (pc: PersonCompanyListItem) => {
      const name = pc.company?.displayName ?? st('sweep.entities.deletedCompany');
      return (
        <LinkedRecordRow
          key={pc.id}
          name={name}
          avatarUrl={pc.company?.avatarUrl}
          secondary={pc.company?.industry}
          role={pc.role}
          onOpen={() => onOpenCompany(pc.companyId)}
          menuLabel={st('sweep.entities.moreActions')}
          status={
            pc.endedAt || pc.isPrimary ? (
              <>
                {pc.endedAt && <LinkedRecordStatus tone="gray">{st('sweep.entities.past')}</LinkedRecordStatus>}
                {pc.isPrimary && <LinkedRecordStatus tone="blue">{st('sweep.entities.primary')}</LinkedRecordStatus>}
              </>
            ) : null
          }
          menu={
            <>
              <DropdownMenuItem onClick={() => onOpenCompany(pc.companyId)}>
                <SquareArrowOutUpRight />
                {st('sweep.weldcrm.contactsSection.viewProfile')}
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem
                variant="destructive"
                disabled={unlinkMut.isPending}
                onClick={() => {
                  unlinkMut.mutate(
                    { id: pc.id, personId, companyId: pc.companyId },
                    { onSuccess: () => toast.success(st('sweep.entities.unlinked')) },
                  );
                }}
              >
                <Unlink />
                {st('sweep.entities.unlink')}
              </DropdownMenuItem>
            </>
          }
        />
      );
    },
    [onOpenCompany, personId, unlinkMut, st],
  );

  return (
    <TabListScope>
      <EntityList<PersonCompanyListItem>
        items={items}
        onDisplayedItemsChange={reportDisplayedCompanies}
        isLoading={false}
        error={null}
        filters={filterConfigs}
        applyFilters={applyFilters}
        headerColumns={headerColumns}
        renderRow={renderRow}
        searchPlaceholder={st('sweep.entities.searchCompaniesPlaceholder')}
        searchFields={['name', 'industry', 'role']}
        actionButtons={
          <LinkCompanyPopover
            personId={personId}
            linkedCompanyIds={linkedIds}
            open={linkOpen}
            onOpenChange={setLinkOpen}
          />
        }
        emptyStateClassName={TAB_EMPTY_STATE_TABLE_CLASS}
        emptyState={{
          icon: <CompaniesIllustration />,
          title: st('sweep.entities.noCompaniesYetTitle'),
          description: st('sweep.entities.noCompaniesYetDescription'),
          action: {
            label: st('sweep.entities.addCompany'),
            onClick: () => setLinkOpen(true),
          },
        }}
        noResultsState={{
          title: st('sweep.entities.noCompaniesFoundTitle'),
          description: st('sweep.entities.noCompaniesFoundDescription'),
        }}
      />
    </TabListScope>
  );
}

// ─── Panel ─────────────────────────────────────────────────────────────────

export function PersonPanel({ extraTabs, ...props }: Readonly<PersonPanelProps>) {
  const st = useTranslations();
  const { id, onClose, initialTab } = props;
  const personQuery = usePerson(id);
  const person = personQuery.data?.data as Person | undefined;
  const companiesQuery = usePersonCompanies(id);
  const employments = companiesQuery.data?.data ?? [];

  const shell = useObjectPanelShell({
    ...props,
    width: PERSON_PANEL_WIDTH,
    loading: personQuery.isLoading && !person,
  });
  const mode = shell.mode;
  const { open: openPanel } = useObjectPanel();

  const updateMut = useUpdatePerson();
  const deleteMut = useDeletePerson();
  const archiveMut = useArchivePerson();
  const unarchiveMut = useUnarchivePerson();

  const handleUpdateField = useCallback((patch: Record<string, unknown>) => {
    if (!person) return;
    updateMut.mutate({ id: person.id, data: patch as Parameters<typeof updateMut.mutate>[0]['data'] });
  }, [person, updateMut]);

  const handleUpdateFieldAsync = useCallback(async (patch: Record<string, unknown>) => {
    if (!person) return;
    await updateMut.mutateAsync({ id: person.id, data: patch as Parameters<typeof updateMut.mutate>[0]['data'] });
  }, [person, updateMut]);

  // Delete asks first, like notes, tasks and files: the kebab item only opens
  // the confirmation, the dialog's button does the DELETE.
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);
  const handleDelete = useCallback(() => {
    if (person) setConfirmDeleteOpen(true);
  }, [person]);
  const confirmDelete = useCallback(async () => {
    if (!person) return;
    try {
      await deleteMut.mutateAsync(person.id);
      setConfirmDeleteOpen(false);
      toast.success(st('sweep.entities.personDeleted'));
      onClose();
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : st('sweep.entities.deleteFailed'));
    }
  }, [person, deleteMut, onClose, st]);

  const handleArchiveToggle = useCallback(() => {
    if (!person) return;
    const mut = person.archivedAt ? unarchiveMut : archiveMut;
    mut.mutate(person.id, {
      onSuccess: () =>
        toast.success(person.archivedAt ? st('sweep.entities.unarchived') : st('sweep.entities.archived')),
      onError: (err: unknown) =>
        toast.error(err instanceof Error ? err.message : st('sweep.entities.archiveUpdateFailed')),
    });
  }, [person, archiveMut, unarchiveMut, st]);

  const panelTabs = usePersonTabList();
  const initial: string = useMemo(() => {
    if (initialTab && panelTabs.some((t) => t.id === initialTab)) {
      return initialTab;
    }
    return extraTabs?.[0]?.id ?? 'overview';
  }, [initialTab, extraTabs, panelTabs]);
  const [activeTab, setActiveTab] = useState<string>(initial);
  const isExtraTab = (extraTabs ?? []).some((t) => t.id === activeTab);

  // Tab visibility config — lifted here (like the company panel) so the
  // "Configure tabs" control lives in the header's kebab menu while the tab
  // strip stays a presentational consumer.
  const tabConfigEntries = useMemo<TabConfigEntry[]>(
    () =>
      panelTabs.map((t) => ({
        id: t.id,
        label: t.label,
        required: t.required,
        defaultVisible:
          mode === 'panel'
            ? (t.defaultVisibleInPanel ?? false)
            : (t.defaultVisibleInFullscreen ?? false),
      })),
    [mode, panelTabs],
  );

  const {
    isVisible: isTabVisible,
    toggle: toggleTab,
    resetToDefaults: resetTabs,
  } = useObjectPanelTabConfig({
    objectType: 'person',
    mode,
    tabs: tabConfigEntries,
  });

  useEffect(() => {
    if (isExtraTab || isTabVisible(activeTab)) return;
    const fallback = extraTabs?.[0] ?? panelTabs.find((t) => isTabVisible(t.id));
    if (fallback && fallback.id !== activeTab) setActiveTab(fallback.id);
  }, [activeTab, isExtraTab, isTabVisible, extraTabs, panelTabs]);

  const chatSidebar = (
    <PersonChat personId={id} personName={person?.displayName} />
  );
  // Until the first message exists (it creates the channel) the chat is only a
  // composer: let it hug its height so the details above get the rest of the
  // panel (see EntityDetailView), and leave out the divider line above it.
  const channelQuery = usePersonChannel(id);
  const chatIsEmpty = !channelQuery.data?.data;

  if (!person && personQuery.isError) {
    return (
      <EntityDetailView {...shell.entityDetailViewProps} title={st('sweep.shared.entityType.person')}>
        <CrmRecordLoadFailed error={personQuery.error} onRetry={() => void personQuery.refetch()} />
      </EntityDetailView>
    );
  }

  return (
    <EntityDetailView
      {...shell.entityDetailViewProps}
      contentClassName={tabBodyClassName(mode)}
      avatar={<PersonAvatar person={person} onUpload={(url) => handleUpdateField({ avatarUrl: url })} />}
      title={<PersonTitle person={person} />}
      subheader={
        person?.archivedAt ? (
          <ArchivedRecordBanner
            message={st('sweep.entities.personArchivedBanner')}
            onUnarchive={handleArchiveToggle}
            pending={unarchiveMut.isPending}
          />
        ) : undefined
      }
      actions={
        <PersonActions
          person={person}
          onDelete={handleDelete}
          onArchiveToggle={handleArchiveToggle}
          tabFields={tabConfigEntries}
          isTabVisible={isTabVisible}
          onToggleTab={toggleTab}
          onResetTabs={resetTabs}
        />
      }
      tabs={
        <PersonPanelTabsBar
          activeTab={activeTab}
          setActiveTab={setActiveTab}
          companyCount={employments.length}
          isTabVisible={isTabVisible}
          extraTabs={extraTabs}
          tabList={panelTabs}
        />
      }
      sidebarFitContent={chatIsEmpty}
      sidebar={chatSidebar}
      sidebarDivider={!chatIsEmpty}
      sidebarDefaultSize={mode === 'panel' ? 320 : 500}
      sidebarMinSize={mode === 'panel' ? 140 : 320}
      sidebarMaxSize={mode === 'panel' ? undefined : 900}
      sidebarPersistKey={mode === 'fullscreen' ? 'person-panel-chat-right' : undefined}
      sidebarDefaultCollapsed={false}
      sidebarDefaultOpen
      sidebarLocked={mode === 'fullscreen'}
    >
      {extraTabs?.map((tab) => activeTab === tab.id && <Fragment key={tab.id}>{tab.content}</Fragment>)}
      {person && activeTab === 'overview' && (
        <PersonDetailsTab
          person={person}
          onUpdateField={handleUpdateField}
          onUpdateFieldAsync={handleUpdateFieldAsync}
        />
      )}
      {person && activeTab === 'companies' && (
        <PersonCompaniesTab
          personId={person.id}
          employments={employments}
          onOpenCompany={(companyId) => openPanel({ type: 'company', id: companyId, stack: true })}
        />
      )}
      {person && activeTab === 'finance' && (
        <CrmFinanceTab
          target={{
            kind: 'person',
            id: person.id,
            name: person.displayName,
            firstName: person.firstName,
            lastName: person.lastName,
            email: person.email,
            phone: person.directPhone || person.mobilePhone,
          }}
        />
      )}
      {person && activeTab === 'notes' && (
        <NotesTab
          entityId={person.id}
          entityKind="person"
          entityName={person.displayName}
        />
      )}
      {person && activeTab === 'activity' && (
        <ActivityTab entityId={person.id} entityKind="person" personName={person.displayName} />
      )}
      {person && activeTab === 'usage' && <PersonUsageTab personId={person.id} />}
      {person && activeTab === 'deals' && (
        <DealsTab entityId={person.id} entityKind="person" />
      )}
      {person && activeTab === 'calls' && (
        <CallsTab
          entityId={person.id}
          entityKind="person"
        />
      )}
      {person && activeTab === 'meetings' && (
        <MeetingsTab entityId={person.id} entityKind="person" />
      )}
      {person && activeTab === 'tasks' && (
        <TasksTab
          entityId={person.id}
          entityKind="person"
          entityName={person.displayName}
          entityAvatar={person.avatarUrl || undefined}
        />
      )}
      {person && activeTab === 'files' && (
        <FilesTab entityId={person.id} entityKind="person" />
      )}
      {person && activeTab === 'emails' && (
        <EmailsTab
          entityEmail={person.email ?? undefined}
          entityKind="person"
          entityAvatar={person.avatarUrl || undefined}
        />
      )}
      {person && activeTab === 'forms' && <FormsTab personId={person.id} />}
      {person && activeTab === 'audit' && (
        <AuditTab entityId={person.id} entityKind="person" />
      )}
      <ConfirmDialog
        open={confirmDeleteOpen}
        onOpenChange={setConfirmDeleteOpen}
        title={st('sweep.entities.deletePersonTitle')}
        description={st('sweep.entities.deletePersonDescription', { name: person?.displayName ?? '' })}
        variant="destructive"
        confirmLabel={st('sweep.entities.delete')}
        cancelLabel={st('sweep.entities.cancel')}
        loading={deleteMut.isPending}
        onConfirm={confirmDelete}
      />
    </EntityDetailView>
  );
}
