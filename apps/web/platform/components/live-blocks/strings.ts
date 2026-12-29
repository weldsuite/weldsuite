import { en } from '@weldsuite/i18n/locales/en';
import { getTranslations } from '@/lib/i18n';

export type LiveBlockStrings = typeof en.liveBlocks;
export type SheetDataStrings = typeof en.sheetData;

/** The live blocks' strings in the active language; English where a partial locale has none. */
export function getLiveBlockStrings(): LiveBlockStrings {
  return (getTranslations('liveBlocks') as LiveBlockStrings | undefined) ?? en.liveBlocks;
}

/** Names of the records and fields a table shows, shared with WeldSheets. */
export function getSheetDataStrings(): SheetDataStrings {
  return (getTranslations('sheetData') as SheetDataStrings | undefined) ?? en.sheetData;
}
