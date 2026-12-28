import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useQueries, useQuery } from '@tanstack/react-query';
import { ArrowLeft, Boxes, ChartColumn, Sheet, Table2, Users, type LucideIcon } from 'lucide-react';
import { usePermissions } from '@weldsuite/permissions/react';
import { Button } from '@weldsuite/ui/components/button';
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from '@weldsuite/ui/components/command';
import { LiveBlockMessage, LiveBlockSkeleton } from '@weldsuite/ui/components/live-block';
import type { LiveBlockRef, LiveBlockType } from '@weldsuite/app-api-client/schemas/live-blocks';
import type { SheetSummary } from '@weldsuite/app-api-client/schemas/sheets';
import { useCustomObjects } from '@/hooks/queries/use-custom-objects-queries';
import { useLists } from '@/hooks/queries/use-lists-queries';
import { useWeldPanelProjects, weldpanelKeys } from '@/hooks/queries/use-weldpanel-queries';
import { useDebounce } from '@/hooks/use-debounce';
import { useIsAppInstalled } from '@/hooks/use-is-app-installed';
import { useAppApi } from '@/lib/api/use-app-api';
import { isAppOffered } from '@/lib/edition';
import { cn } from '@/lib/utils';
import { focusNextPicker, pickerWantsFocus } from './picker-focus';
import { getLiveBlockStrings, getSheetDataStrings } from './strings';

type Pick = (ref: LiveBlockRef) => void;

interface LiveSourcePickerProps {
  type: LiveBlockType;
  icon: LucideIcon;
  onPick: Pick;
  /** Take the height of the element around it and scroll inside. */
  fill?: boolean;
  /** Closes the picker of a block that already has a source. */
  onCancel?: () => void;
}

/**
 * Chooses what a live block shows. It lists only what this person can open;
 * the block then stores a reference, never what it holds. It sits inside the
 * editor, so key and mouse events are kept away from ProseMirror, which would
 * otherwise edit the document.
 */
export function LiveSourcePicker({ type, icon: Icon, fill, onPick, onCancel }: Readonly<LiveSourcePickerProps>) {
  const t = getLiveBlockStrings();
  return (
    <fieldset
      contentEditable={false}
      aria-label={t.picker.title[type]}
      onKeyDown={(event) => {
        event.stopPropagation();
        if (event.key === 'Escape') onCancel?.();
      }}
      onMouseDown={(event) => event.stopPropagation()}
      className={cn('w-full min-w-0 overflow-hidden rounded-lg border bg-popover', fill && 'h-full overflow-y-auto')}
    >
      <div className="flex min-h-10 items-center gap-2 border-b bg-muted/30 px-3 py-1">
        <Icon className="size-4 shrink-0 text-muted-foreground" aria-hidden />
        <span className="min-w-0 truncate text-sm font-medium">{t.picker.title[type]}</span>
        {onCancel && (
          <Button type="button" variant="ghost" size="sm" className="ml-auto h-7" onClick={onCancel}>
            {t.picker.cancel}
          </Button>
        )}
      </div>
      {type === 'crmList' && <CrmLists onPick={onPick} />}
      {type === 'panelChart' && <Reports onPick={onPick} />}
      {type === 'liveTable' && <Tables onPick={onPick} />}
      {/* Not a `<p>`: the editor sizes those as its own text. */}
      <div className="border-t px-3 py-2 text-xs text-muted-foreground">{t.picker.hint}</div>
    </fieldset>
  );
}

/** Long lists are searched on the server, once typing pauses. */
const SEARCH_DELAY_MS = 250;

interface OptionListProps {
  loading: boolean;
  failed: boolean;
  /** Said instead of the list when there is nothing to choose from. */
  empty: string | null;
  search?: string;
  onSearch?: (search: string) => void;
  children: ReactNode;
}

function OptionList({ loading, failed, empty, search, onSearch, children }: Readonly<OptionListProps>) {
  const t = getLiveBlockStrings();
  // Read once: another person's editor shows this same empty block, and must not take their caret.
  const [focus] = useState(pickerWantsFocus);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (!focus) return;
    // After the slash menu has closed, which gives the focus back to the text.
    const timer = setTimeout(() => input.current?.focus({ preventScroll: true }), 50);
    return () => clearTimeout(timer);
  }, [focus]);
  if (failed) return <LiveBlockMessage title={t.picker.error} />;
  if (empty && !loading) return <LiveBlockMessage title={empty} />;
  return (
    <Command className="bg-transparent">
      <CommandInput ref={input} placeholder={t.picker.search} value={search} onValueChange={onSearch} />
      <CommandList className="max-h-64">
        {/* The search field stays while options load, so the caret does too. */}
        {loading ? (
          <LiveBlockSkeleton label={t.loading} rows={3} />
        ) : (
          <>
            <CommandEmpty>{t.picker.noResults}</CommandEmpty>
            {children}
          </>
        )}
      </CommandList>
    </Command>
  );
}

function Option({
  id,
  name,
  icon: Icon,
  onSelect,
}: Readonly<{ id: string; name: string; icon: LucideIcon; onSelect: () => void }>) {
  return (
    // The id keeps two sources with one name apart; only the name is searched.
    <CommandItem value={id} keywords={[name]} onSelect={onSelect}>
      <Icon className="size-4 text-muted-foreground" aria-hidden />
      <span className="truncate">{name}</span>
    </CommandItem>
  );
}

function CrmLists({ onPick }: Readonly<{ onPick: Pick }>) {
  const t = getLiveBlockStrings();
  const { can } = usePermissions();
  const [search, setSearch] = useState('');
  const { data, isLoading, isError } = useLists(undefined, useDebounce(search.trim(), SEARCH_DELAY_MS));
  const readable = (data?.data ?? []).filter((list) => list.kind === 'company' || can('people:read'));
  const groups = [
    { kind: 'company', heading: t.picker.companies },
    { kind: 'person', heading: t.picker.people },
  ].map((group) => ({ ...group, lists: readable.filter((list) => list.kind === group.kind) }));

  return (
    <OptionList
      loading={isLoading}
      failed={isError}
      empty={readable.length === 0 && !search ? t.picker.noLists : null}
      search={search}
      onSearch={setSearch}
    >
      {groups
        .filter((group) => group.lists.length > 0)
        .map((group) => (
          <CommandGroup key={group.kind} heading={group.heading}>
            {group.lists.map((list) => (
              <Option
                key={list.id}
                id={list.id}
                name={list.name}
                icon={Users}
                onSelect={() => onPick({ kind: 'crm_list', listId: list.id })}
              />
            ))}
          </CommandGroup>
        ))}
    </OptionList>
  );
}

function Reports({ onPick }: Readonly<{ onPick: Pick }>) {
  const t = getLiveBlockStrings();
  const { weldpanel } = useAppApi();
  const projects = useWeldPanelProjects();
  const reports = useQueries({
    queries: (projects.data ?? []).map((project) => ({
      queryKey: weldpanelKeys.reportList({ projectId: project.id }),
      queryFn: () => weldpanel.reports.list({ projectId: project.id }),
    })),
  });
  const groups = (projects.data ?? [])
    .map((project, i) => ({ project, reports: reports[i]?.data?.data ?? [] }))
    .filter((group) => group.reports.length > 0);

  return (
    <OptionList
      loading={projects.isLoading || reports.some((query) => query.isLoading)}
      // One project that fails to load leaves the others to choose from.
      failed={projects.isError || (groups.length === 0 && reports.some((query) => query.isError))}
      empty={groups.length === 0 ? t.picker.noCharts : null}
    >
      {groups.map((group) => (
        <CommandGroup key={group.project.id} heading={group.project.name}>
          {group.reports.map((report) => (
            <Option
              key={report.id}
              id={report.id}
              name={report.name}
              icon={ChartColumn}
              onSelect={() => onPick({ kind: 'panel_chart', reportId: report.id })}
            />
          ))}
        </CommandGroup>
      ))}
    </OptionList>
  );
}

/** Most spreadsheets listed at once; a search looks through all of them. */
const SHEETS_LISTED = 100;

function Tables({ onPick }: Readonly<{ onPick: Pick }>) {
  const t = getLiveBlockStrings();
  const { can } = usePermissions();
  const { sheets } = useAppApi();
  const [sheet, setSheet] = useState<SheetSummary | null>(null);
  const [search, setSearch] = useState('');
  const term = useDebounce(search.trim(), SEARCH_DELAY_MS);

  const hasSheets = useIsAppInstalled('weldsheets') && isAppOffered('weldsheets') && can('sheets:read');
  const objects = useCustomObjects({ status: 'active' });
  const files = useQuery({
    queryKey: ['live-blocks', 'sheets', term],
    queryFn: () => sheets.list({ search: term || undefined, limit: SHEETS_LISTED }),
    enabled: hasSheets,
    meta: { persist: false },
  });

  const open = (file: SheetSummary) => {
    focusNextPicker();
    setSheet(file);
  };

  if (sheet) return <ConnectedTables sheet={sheet} onPick={onPick} onBack={() => setSheet(null)} />;

  const readable = (objects.data ?? []).filter((object) => can(`weldobjects:${object.slug}:read`));
  const listed = files.data?.data ?? [];
  const nothing = readable.length === 0 && listed.length === 0 && !search;
  return (
    <OptionList
      loading={objects.isLoading || files.isLoading}
      failed={objects.isError && (files.isError || !hasSheets)}
      empty={nothing ? t.picker.noTables : null}
      search={search}
      onSearch={setSearch}
    >
      {readable.length > 0 && (
        <CommandGroup heading={t.picker.objects}>
          {readable.map((object) => (
            <Option
              key={object.id}
              id={object.id}
              name={object.labelPlural}
              icon={Boxes}
              onSelect={() => onPick({ kind: 'object_list', slug: object.slug })}
            />
          ))}
        </CommandGroup>
      )}
      {listed.length > 0 && (
        <CommandGroup heading={t.picker.spreadsheets}>
          {listed.map((file) => (
            <Option key={file.id} id={file.id} name={file.name} icon={Sheet} onSelect={() => open(file)} />
          ))}
        </CommandGroup>
      )}
    </OptionList>
  );
}

function ConnectedTables({
  sheet,
  onPick,
  onBack,
}: Readonly<{ sheet: SheetSummary; onPick: Pick; onBack: () => void }>) {
  const t = getLiveBlockStrings();
  const names = getSheetDataStrings();
  const { sheets } = useAppApi();
  const { data, isLoading, isError } = useQuery({
    queryKey: ['live-blocks', 'sheet-tables', sheet.id],
    queryFn: () => sheets.dataSources(sheet.id),
    meta: { persist: false },
  });
  const sources = data?.data ?? [];
  return (
    <>
      <div className="border-b p-1">
        <Button type="button" variant="ghost" size="sm" className="h-7" onClick={onBack}>
          <ArrowLeft className="size-3.5" aria-hidden />
          {t.picker.back}
        </Button>
      </div>
      <OptionList loading={isLoading} failed={isError} empty={sources.length === 0 ? t.picker.noConnected : null}>
        <CommandGroup heading={sheet.name}>
          {sources.map((source) => (
            <Option
              key={source.id}
              id={source.id}
              name={`${names.objects[source.objectType]}: ${source.definition.headers.join(', ')}`}
              icon={Table2}
              onSelect={() => onPick({ kind: 'sheet_table', sheetId: sheet.id, sourceId: source.id })}
            />
          ))}
        </CommandGroup>
      </OptionList>
    </>
  );
}
