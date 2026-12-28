import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSetAtom } from 'jotai';
import { toast } from 'sonner';
import { ArrowRightLeft, ListPlus } from 'lucide-react';
import { useTranslations } from '@weldsuite/i18n/client';
import type { LemlistSearchRow, SavedLeadInput } from '@weldsuite/app-api-client/schemas/welddata';
import { EntityGrid, type EntityGridActions } from '@/components/entity-grid';
import { ContextMenuItem } from '@weldsuite/ui/components/context-menu';
import { useObjectPanel } from '@/components/object-panel';
import {
  welddataLeadCacheAtom,
  welddataLeadFromSearchRow,
} from '@/components/objects/welddata-lead';
import {
  useAddLeads,
  useConvertSearchLeads,
  useWelddataLists,
} from '@/hooks/queries/use-welddata-queries';
import { logoDomainForLead, useRowsWithCompanyLogos } from '@/lib/crm/company-logo';
import { AddToCrmListDialog } from './add-to-crm-list-dialog';
import {
  buildLeadColumns,
  buildLeadGridConfig,
  leadColumnOptionsForKind,
} from '../config/lead-grid-config';

/** Why there are no rows: nothing searched yet, still searching, the search failed, or nothing matched. */
export type WelddataSearchState = 'idle' | 'searching' | 'failed' | 'done';

const EMPTY_TEXT = {
  idle: { title: 'welddata.search.startTitle', hint: 'welddata.search.searchPrompt' },
  searching: { title: 'welddata.search.searchingTitle', hint: null },
  failed: { title: 'welddata.search.failedTitle', hint: 'welddata.search.failedHint' },
  done: { title: 'welddata.search.noResultsTitle', hint: 'welddata.search.noResultsHint' },
} as const satisfies Record<WelddataSearchState, { title: string; hint: string | null }>;

interface WelddataSearchGridProps {
  state: WelddataSearchState;
  rows: LemlistSearchRow[];
  kind: 'person' | 'company';
  onLoadMore?: () => void;
  hasMore?: boolean;
  isFetchingMore?: boolean;
  /** Server-search bar (keyword + Search + count) rendered inside the toolbar. */
  toolbarActions?: React.ReactNode;
}

function toSavedLead(row: LemlistSearchRow): SavedLeadInput {
  return {
    kind: row.kind,
    lemlistId: row.id,
    name: row.name ?? undefined,
    email: row.email ?? undefined,
    title: row.title ?? undefined,
    companyName: row.companyName ?? undefined,
    domain: row.domain ?? undefined,
    industry: row.industry ?? undefined,
    location: row.location ?? undefined,
    country: row.country ?? undefined,
    companySize: row.companySize ?? undefined,
    linkedinUrl: row.linkedinUrl ?? undefined,
    data: row.raw,
  };
}

/**
 * Search results rendered through the shared EntityGrid (same component as
 * /weldcrm/people). Row selection + the grid's built-in "Add to list" picker
 * replace the old bespoke table and dialog; lists come from the workspace's
 * WeldData lists (created from the sidebar).
 */
export function WelddataSearchGrid({
  state,
  rows,
  kind,
  onLoadMore,
  hasMore,
  isFetchingMore,
  toolbarActions,
}: Readonly<WelddataSearchGridProps>) {
  const t = useTranslations();
  const addLeads = useAddLeads();
  const convertSearch = useConvertSearchLeads();
  const { data: listsResp } = useWelddataLists();
  const { open: openObjectPanel } = useObjectPanel();
  const cacheLead = useSetAtom(welddataLeadCacheAtom);

  // The lead panel reads leads from this cache, so the panel's previous / next
  // arrows can only reach rows that are in it: stash every loaded row.
  useEffect(() => {
    if (rows.length === 0) return;
    cacheLead((prev) => {
      const next = { ...prev };
      for (const row of rows) next[row.id] = welddataLeadFromSearchRow(row);
      return next;
    });
  }, [rows, cacheLead]);

  // "Add to CRM list" dialog state. Rows are stashed when the action fires;
  // the grid selection is cleared after a successful add.
  const [crmListOpen, setCrmListOpen] = useState(false);
  const [crmListLeads, setCrmListLeads] = useState<SavedLeadInput[]>([]);
  const clearSelectionRef = useRef<(() => void) | null>(null);

  const openAddToCrmList = useCallback(
    (rowsToAdd: LemlistSearchRow[], clearSelection?: () => void) => {
      if (rowsToAdd.length === 0) return;
      setCrmListLeads(rowsToAdd.map(toSavedLead));
      clearSelectionRef.current = clearSelection ?? null;
      setCrmListOpen(true);
    },
    [],
  );

  // Convert search rows straight into CRM people/companies (no list needed).
  const convertRows = useCallback(
    async (rowsToConvert: LemlistSearchRow[]) => {
      const leads = rowsToConvert.map(toSavedLead);
      if (leads.length === 0) return;
      try {
        const res = await convertSearch.mutateAsync({ leads, createCompany: true });
        toast.success(
          res.converted === 1
            ? t('welddata.toasts.converted')
            : t('welddata.toasts.convertedMany', { count: res.converted }),
        );
      } catch {
        toast.error(t('welddata.toasts.convertFailed'));
      }
    },
    [convertSearch, t],
  );

  const config = useMemo(() => {
    // Company searches get company columns; person searches get person columns.
    // Email is excluded — the database search never returns it.
    const columns = buildLeadColumns<LemlistSearchRow>(leadColumnOptionsForKind(kind));
    return {
      ...buildLeadGridConfig(columns),
      emptyTitle: t(EMPTY_TEXT[state].title),
      emptyHint: EMPTY_TEXT[state].hint ? t(EMPTY_TEXT[state].hint) : '',
      // Right-click a single row → convert to CRM, or add it to a CRM list.
      renderRowContextMenu: (row: LemlistSearchRow) => (
        <>
          <ContextMenuItem onSelect={() => convertRows([row])}>
            {t('welddata.detail.convert')}
          </ContextMenuItem>
          <ContextMenuItem onSelect={() => openAddToCrmList([row])}>
            {t('welddata.crmList.add')}
          </ContextMenuItem>
        </>
      ),
    };
  }, [kind, state, convertRows, openAddToCrmList, t]);

  // Only lists of the same kind as the current search can receive these rows —
  // a list never mixes people and companies.
  const availableLists = useMemo(
    () =>
      (listsResp?.data ?? [])
        .filter((l) => l.kind === kind)
        .map((l) => ({
          id: l.id,
          title: l.name,
          color: l.color || 'bg-blue-500',
        })),
    [listsResp, kind],
  );

  const rowById = useMemo(() => new Map(rows.map((r) => [r.id, r])), [rows]);

  // The provider rarely sends a company logo; ours is looked up from the
  // company's own website instead (never from a third-party favicon service).
  const displayRows = useRowsWithCompanyLogos(rows, logoDomainForLead);

  const actions: EntityGridActions<LemlistSearchRow> = useMemo(
    () => ({
      // Clicking a row opens a read-only object panel for that lead. Search
      // rows aren't persisted, so stash the clicked row in the panel cache
      // first, then open the panel by its id.
      onRowClick: (row) => {
        cacheLead((prev) => ({ ...prev, [row.id]: welddataLeadFromSearchRow(row) }));
        openObjectPanel({ type: 'welddata-lead', id: row.id });
      },
      // Search results are read-only; updates/deletes are not offered.
      onUpdateEntity: () => Promise.resolve({ success: false }),
      onDeleteEntity: () => Promise.resolve({ success: true }),
      onAddToList: async (ids, listId) => {
        const leads = ids
          .map((id) => rowById.get(id))
          .filter((r): r is LemlistSearchRow => Boolean(r))
          .map(toSavedLead);
        if (leads.length === 0) return;
        try {
          const res = await addLeads.mutateAsync({ listId, input: { leads } });
          toast.success(t('welddata.toasts.leadsAdded', { count: res.added }));
          if (res.skipped > 0) {
            toast.info(t('welddata.toasts.leadsSkipped', { count: res.skipped }));
          }
        } catch {
          toast.error(t('welddata.toasts.searchFailed'));
        }
      },
      // Selection-bar actions: convert the checked rows to CRM, or add them
      // straight to a CRM list (the dialog clears the selection on success).
      bulkActions: [
        {
          id: 'convert-to-crm',
          label: t('welddata.detail.moveToCrm'),
          icon: ArrowRightLeft,
          onAction: async (ids, clearSelection) => {
            const rowsToConvert = ids
              .map((id) => rowById.get(id))
              .filter((r): r is LemlistSearchRow => Boolean(r));
            await convertRows(rowsToConvert);
            clearSelection();
          },
        },
        {
          id: 'add-to-crm-list',
          label: t('welddata.crmList.add'),
          icon: ListPlus,
          onAction: (ids, clearSelection) => {
            const rowsToAdd = ids
              .map((id) => rowById.get(id))
              .filter((r): r is LemlistSearchRow => Boolean(r));
            openAddToCrmList(rowsToAdd, clearSelection);
          },
        },
      ],
    }),
    [addLeads, rowById, t, cacheLead, openObjectPanel, convertRows, openAddToCrmList],
  );

  return (
    <>
      <EntityGrid
        // Remount on kind change so person/company column sets never bleed
        // together via EntityGrid's column-sync merge.
        key={kind}
        config={config}
        actions={actions}
        entities={displayRows}
        pagination={{ page: 1, pageSize: rows.length || 25, totalCount: rows.length, totalPages: 1, hasMore }}
        availableLists={availableLists}
        // Show only the Sort + View settings (show/hide columns) controls. Search
        // is owned by the page's server-side keyword bar, and there are no
        // create/import/export actions, so the toolbar reduces to those two.
        hideToolbarSearch
        hideToolbarFilter
        toolbarActions={toolbarActions}
        onLoadMore={onLoadMore}
        hasMore={hasMore}
        isFetchingMore={isFetchingMore}
        objectPanel={{ type: 'welddata-lead' }}
      />

      <AddToCrmListDialog
        open={crmListOpen}
        onOpenChange={setCrmListOpen}
        kind={kind}
        leads={crmListLeads}
        onAdded={() => clearSelectionRef.current?.()}
      />
    </>
  );
}
