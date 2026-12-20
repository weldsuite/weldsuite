import { useMemo } from 'react';
import { useWeldApp } from '@weldsuite/app-sdk/react';
import type { DetailPanelLabels, EntityGridLabels } from '@weldsuite/app-sdk/ui';

/**
 * Every string the app shows, in English. The kit's components hold no text
 * of their own: they get these as labels. `{name}` and `{count}` are filled in
 * with `fill`.
 */
const en = {
  loading: 'Loading…',
  none: '—',
  error: 'Something went wrong',
  items: {
    one: 'Item',
    many: 'Items',
    new: 'New item',
    search: 'Search items',
    emptyTitle: 'No items yet',
    emptyBody: 'Items you add show up here.',
    loadFailed: 'The items could not be loaded.',
  },
  fields: {
    name: 'Name',
    status: 'Status',
    owner: 'Added by',
    created: 'Created',
    notes: 'Notes',
  },
  status: {
    open: 'Open',
    done: 'Done',
  },
  panel: {
    details: 'Details',
    notes: 'Notes',
    noNotes: 'No notes yet',
    edit: 'Edit',
    delete: 'Delete',
    back: 'Back',
    previous: 'Previous item',
    next: 'Next item',
    close: 'Close',
  },
  form: {
    save: 'Save',
    cancel: 'Cancel',
  },
  remove: {
    titleOne: 'Delete {name}?',
    titleMany: 'Delete {count} items?',
    body: 'This cannot be undone.',
    doneOne: 'Item deleted',
    doneMany: '{count} items deleted',
  },
  toast: {
    created: 'Item added',
    saved: 'Item saved',
  },
  grid: {
    export: 'Export CSV',
    sort: 'Sort',
    sortAscending: 'Ascending',
    sortDescending: 'Descending',
    clearSort: 'Clear sort',
    selectAll: 'Select all',
    selectRow: 'Select {name}',
    selected: 'selected',
    delete: 'Delete',
    clearSelection: 'Clear',
    noResults: 'No items match your search.',
  },
};

export type Messages = typeof en;

const nl: Messages = {
  loading: 'Laden…',
  none: '—',
  error: 'Er ging iets mis',
  items: {
    one: 'Item',
    many: 'Items',
    new: 'Nieuw item',
    search: 'Items zoeken',
    emptyTitle: 'Nog geen items',
    emptyBody: 'Items die je toevoegt, staan hier.',
    loadFailed: 'De items konden niet worden geladen.',
  },
  fields: {
    name: 'Naam',
    status: 'Status',
    owner: 'Toegevoegd door',
    created: 'Aangemaakt',
    notes: 'Notities',
  },
  status: {
    open: 'Open',
    done: 'Klaar',
  },
  panel: {
    details: 'Details',
    notes: 'Notities',
    noNotes: 'Nog geen notities',
    edit: 'Bewerken',
    delete: 'Verwijderen',
    back: 'Terug',
    previous: 'Vorig item',
    next: 'Volgend item',
    close: 'Sluiten',
  },
  form: {
    save: 'Opslaan',
    cancel: 'Annuleren',
  },
  remove: {
    titleOne: '{name} verwijderen?',
    titleMany: '{count} items verwijderen?',
    body: 'Dit kan niet ongedaan worden gemaakt.',
    doneOne: 'Item verwijderd',
    doneMany: '{count} items verwijderd',
  },
  toast: {
    created: 'Item toegevoegd',
    saved: 'Item opgeslagen',
  },
  grid: {
    export: 'CSV exporteren',
    sort: 'Sorteren',
    sortAscending: 'Oplopend',
    sortDescending: 'Aflopend',
    clearSort: 'Sortering wissen',
    selectAll: 'Alles selecteren',
    selectRow: '{name} selecteren',
    selected: 'geselecteerd',
    delete: 'Verwijderen',
    clearSelection: 'Wissen',
    noResults: 'Geen items gevonden.',
  },
};

/** Add a language here, keyed by its code (`de`, `fr`, …). */
const MESSAGES: Record<string, Messages> = { en, nl };

/** The strings for a locale such as `nl-NL`; English when there are none. */
export function messagesFor(locale: string): Messages {
  const language = locale.toLowerCase().split('-')[0];
  return MESSAGES[language] ?? en;
}

/** The strings in the member's language, which WeldSuite passes to the app. */
export function useStrings(): Messages {
  const { locale } = useWeldApp();
  return useMemo(() => messagesFor(locale), [locale]);
}

/** Fills `{name}`-style placeholders: `fill('Delete {name}?', { name })`. */
export function fill(template: string, values: Record<string, string | number>): string {
  return template.replace(/\{(\w+)\}/g, (match, key: string) => String(values[key] ?? match));
}

export function gridLabels(t: Messages): EntityGridLabels {
  return {
    ...t.grid,
    newEntity: t.items.new,
    search: t.items.search,
    loading: t.loading,
    selectRow: (name) => fill(t.grid.selectRow, { name }),
  };
}

export function panelLabels(t: Messages): DetailPanelLabels {
  const { back, previous, next, close } = t.panel;
  return { back, previous, next, close };
}
