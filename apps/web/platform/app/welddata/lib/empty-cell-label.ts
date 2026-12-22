import type { WelddataCell, WelddataColumn } from '@weldsuite/app-api-client/schemas/welddata';

/** What an empty, finished cell says: for the phone finder, why it is empty. */
export function emptyCellLabelKey(column: WelddataColumn, cell: WelddataCell | undefined) {
  if (column.config.type !== 'phone_finder') return 'welddata.enrich.nothingFound';
  if (cell?.data?.reason === 'no_domain') return 'welddata.enrich.phoneNoDomain';
  // Columns saved with the web-search option, and their older cells.
  if (column.config.webSearchFallback || cell?.data?.unavailable) return 'welddata.enrich.phoneNoNumberNoSearch';
  return 'welddata.enrich.phoneNoNumber';
}
