/**
 * The "WeldCRM" section of a WeldPanel user's or group's Details tab (ADR
 * PANEL-017): the WeldCRM person or company it belongs with, how that was
 * found (linked by hand, the same email, the group type's match property),
 * and, for members who may change WeldCRM records, Link / Change, Unlink,
 * "Not this one" and Undo.
 *
 * Shown only where WeldCRM is installed and the member can read that kind of
 * WeldCRM record; the server applies their owner scope on top.
 */

import { useMemo, useState } from 'react';
import { toast } from 'sonner';
import { Building2, UserRound } from 'lucide-react';
import { useCan } from '@weldsuite/permissions/react';
import type { PanelCrmProfileParams, PanelCrmRecordDto } from '@weldsuite/app-api-client/schemas/weldpanel-crm-links';
import { Button } from '@weldsuite/ui/components/button';
import { Popover, PopoverContent, PopoverTrigger } from '@weldsuite/ui/components/popover';
import { PanelSection } from '@/components/objects/_shared/record-panel-parts';
import { RecordPickerMenu, type RecordPickerOption } from '@/components/objects/_shared/record-picker-menu';
import { useCompanies } from '@/components/objects/company/use-company-data';
import { usePeople } from '@/components/objects/person/use-person-data';
import { useAppAccess } from '@/hooks/use-app-access';
import { useDebounce } from '@/hooks/use-debounce';
import {
  useClearWeldPanelProfileLink,
  useLinkWeldPanelProfile,
  useRejectWeldPanelMatch,
  useWeldPanelCrmProfileLink,
} from '@/hooks/queries/use-weldpanel-crm-links-queries';
import { useI18n } from '@/lib/i18n/provider';
import { Link } from '@/lib/router';

/** Where a WeldCRM record opens. */
export function crmRecordHref(record: Pick<PanelCrmRecordDto, 'kind' | 'id'>): string {
  const id = encodeURIComponent(record.id);
  return record.kind === 'person' ? `/weldcrm/people/${id}` : `/weldcrm/companies?stack=company:${id}:panel`;
}

/**
 * The profile's WeldCRM link, where the member may see it: WeldCRM installed
 * and `people:read` (a user) or `companies:read` (a group). `visible` false
 * means there is nothing to show.
 */
export function usePanelCrmLink(params: PanelCrmProfileParams) {
  const { isInstalled, isLoading } = useAppAccess('weldcrm');
  const canRead = useCan(params.kind === 'person' ? 'people:read' : 'companies:read');
  const visible = !isLoading && isInstalled && canRead;
  const query = useWeldPanelCrmProfileLink(params, visible);
  return { visible, query };
}

type PickedOption = RecordPickerOption;

type PickerProps = Readonly<{ currentId: string | null; onPick: (option: PickedOption) => void; disabled: boolean }>;

/** The typed search and the list filters it gives, debounced. */
function usePickerSearch() {
  const [search, setSearch] = useState('');
  const debounced = useDebounce(search, 200);
  const filters = debounced ? { limit: 25, search: debounced } : { limit: 25 };
  return { search, setSearch, filters };
}

function PickerShell({
  kind,
  options,
  isLoading,
  search,
  onSearch,
  placeholder,
  currentId,
  onPick,
  disabled,
}: PickerProps &
  Readonly<{
    kind: 'person' | 'company';
    options: PickedOption[];
    isLoading: boolean;
    search: string;
    onSearch: (value: string) => void;
    placeholder: string;
  }>) {
  const { t } = useI18n();
  return (
    <RecordPickerMenu
      options={options}
      kind={kind}
      isLoading={isLoading}
      loadingLabel={t.common.ui.table.loading}
      emptyLabel={t.common.ui.table.noResults}
      isChecked={(option) => option.id === currentId}
      isDisabled={() => disabled}
      onSelect={onPick}
      search={{ value: search, onChange: onSearch, placeholder }}
    />
  );
}

/**
 * The search menus, mounted only while open: WeldCRM people for a user, companies for a group. One component per
 * kind, so only that kind's list query (and live sync) runs.
 */
function PeoplePicker(props: PickerProps) {
  const { t } = useI18n();
  const { search, setSearch, filters } = usePickerSearch();
  const people = usePeople({ ...filters, inCrm: true });
  const options = useMemo<PickedOption[]>(
    () => (people.data?.data ?? []).map((person) => ({ id: person.id, name: person.displayName, detail: person.email, avatarUrl: person.avatarUrl })),
    [people.data],
  );
  return (
    <PickerShell
      {...props}
      kind="person"
      options={options}
      isLoading={people.isLoading}
      search={search}
      onSearch={setSearch}
      placeholder={t.weldpanel.observe.crmLink.searchPeople}
    />
  );
}

function CompanyPicker(props: PickerProps) {
  const { t } = useI18n();
  const { search, setSearch, filters } = usePickerSearch();
  const companies = useCompanies(filters);
  const options = useMemo<PickedOption[]>(
    () =>
      (companies.data?.data ?? []).map((company) => ({ id: company.id, name: company.displayName, detail: company.website, avatarUrl: company.avatarUrl })),
    [companies.data],
  );
  return (
    <PickerShell
      {...props}
      kind="company"
      options={options}
      isLoading={companies.isLoading}
      search={search}
      onSearch={setSearch}
      placeholder={t.weldpanel.observe.crmLink.searchCompanies}
    />
  );
}

export function CrmLinkSection({ params }: Readonly<{ params: PanelCrmProfileParams }>) {
  const { t, format } = useI18n();
  const tl = t.weldpanel.observe.crmLink;
  const { visible, query } = usePanelCrmLink(params);
  const link = useLinkWeldPanelProfile();
  const reject = useRejectWeldPanelMatch();
  const clear = useClearWeldPanelProfileLink();
  const [open, setOpen] = useState(false);
  const busy = link.isPending || reject.isPending || clear.isPending;

  if (!visible) return null;
  if (query.isError) {
    return (
      <PanelSection title={tl.title}>
        <p className="text-sm text-muted-foreground">{tl.loadFailed}</p>
      </PanelSection>
    );
  }
  const view = query.data;
  if (!view) {
    return (
      <PanelSection title={tl.title}>
        <div className="h-9 animate-pulse rounded-md bg-muted" />
      </PanelSection>
    );
  }
  const { record, source, rejected, canEdit } = view;
  const Icon = params.kind === 'person' ? UserRound : Building2;

  const pick = (option: PickedOption) => {
    setOpen(false);
    link.mutate(
      { ...params, crmId: option.id },
      {
        onSuccess: () => toast.success(format(tl.linked, { name: option.name })),
        onError: () => toast.error(tl.failed),
      },
    );
  };
  const turnDown = (crmId: string) =>
    reject.mutate(
      { ...params, crmId },
      { onSuccess: () => toast.success(tl.turnedDown), onError: () => toast.error(tl.failed) },
    );
  const remove = (done: string) =>
    clear.mutate(params, { onSuccess: () => toast.success(done), onError: () => toast.error(tl.failed) });

  return (
    <PanelSection title={tl.title}>
      {record ? (
        <div className="flex items-center gap-2">
          <span className="flex size-7 shrink-0 items-center justify-center rounded-md bg-muted" aria-hidden>
            <Icon className="size-3.5 text-muted-foreground" />
          </span>
          <div className="min-w-0 flex-1">
            <Link href={crmRecordHref(record)} className="block truncate text-sm font-medium text-foreground underline-offset-4 hover:underline">
              {record.name}
            </Link>
            <p className="truncate text-xs text-muted-foreground">
              {[record.email ?? record.domain, source ? tl.source[source] : null].filter(Boolean).join(' · ')}
            </p>
          </div>
        </div>
      ) : (
        <p className="text-sm text-muted-foreground">
          {rejected ? format(tl.rejected, { name: rejected.name }) : tl.notLinked[params.kind]}
        </p>
      )}

      {canEdit && (
        <div className="flex flex-wrap gap-2">
          <Popover open={open} onOpenChange={setOpen}>
            <PopoverTrigger asChild>
              <Button type="button" variant="outline" size="sm" className="h-8" disabled={busy}>
                {record ? tl.change : tl.link}
              </Button>
            </PopoverTrigger>
            <PopoverContent align="start" className="w-80 max-w-[calc(100vw-2rem)] p-0">
              {params.kind === 'person' ? (
                <PeoplePicker currentId={record?.id ?? null} onPick={pick} disabled={busy} />
              ) : (
                <CompanyPicker currentId={record?.id ?? null} onPick={pick} disabled={busy} />
              )}
            </PopoverContent>
          </Popover>
          {record && source === 'manual' && (
            <Button type="button" variant="ghost" size="sm" className="h-8" disabled={busy} onClick={() => remove(tl.unlinked)}>
              {tl.unlink}
            </Button>
          )}
          {record && source !== 'manual' && (
            <Button type="button" variant="ghost" size="sm" className="h-8" disabled={busy} onClick={() => turnDown(record.id)}>
              {tl.notThisOne}
            </Button>
          )}
          {!record && rejected && (
            <Button type="button" variant="ghost" size="sm" className="h-8" disabled={busy} onClick={() => remove(tl.restored)}>
              {tl.undo}
            </Button>
          )}
        </div>
      )}
    </PanelSection>
  );
}
