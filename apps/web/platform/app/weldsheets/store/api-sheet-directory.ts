import type { createSheetsApi } from '@weldsuite/app-api-client/domains/sheets';
import type { SheetFileLocale, SheetSummary } from '@weldsuite/app-api-client/schemas/sheets';
import { Engine } from '@weldsuite/sheets-engine';
import { sheetLocale } from '../editor/number-formats';
import { xlsxFile } from '../files';
import type { ImportedSheet, NewSheet, SheetDirectory, SheetMeta } from './sheet-store';

type SheetsApi = ReturnType<typeof createSheetsApi>;

/** The home page shows recent sheets; older ones are found in WeldDrive. */
const LIST_LIMIT = 100;
/** The most the API gives at a time, for reading every sheet. */
const PAGE_LIMIT = 200;

/** Spreadsheets in sheets-api (each one a WeldDrive file). */
export class ApiSheetDirectory implements SheetDirectory {
  constructor(private readonly api: SheetsApi) {}

  async list({ every = false }: { every?: boolean } = {}): Promise<SheetMeta[]> {
    if (!every) return (await this.api.list({ limit: LIST_LIMIT })).data.map(toMeta);
    // By id: one made or changed while the pages are read moves the others along, onto the next page again.
    const all = new Map<string, SheetMeta>();
    let cursor: string | undefined;
    do {
      const { data, pagination } = await this.api.list({ limit: PAGE_LIMIT, cursor });
      for (const sheet of data) all.set(sheet.id, toMeta(sheet));
      cursor = pagination.hasMore ? (pagination.cursor ?? undefined) : undefined;
    } while (cursor);
    return [...all.values()];
  }

  async create({ name, firstTabName, folderId, content }: NewSheet): Promise<SheetMeta> {
    if (!content) return toMeta((await this.api.create({ name, firstTabName, ...(folderId ? { folderId } : {}) })).data);
    // The API makes empty spreadsheets, or reads them from a file: one with content is sent as the Excel file it would download as.
    const file = await xlsxFile(Engine.fromSnapshot(content.workbook), name, sheetLocale(content.locale).format);
    const { data } = await this.api.importFile(file, { name, folderId, locale: content.locale });
    return toMeta(data.sheet);
  }

  async rename(id: string, name: string): Promise<void> {
    await this.api.update(id, { name });
  }

  async remove(id: string): Promise<void> {
    await this.api.remove(id);
  }

  async importFile(file: File, locale: SheetFileLocale): Promise<ImportedSheet> {
    const { data } = await this.api.importFile(file, { locale });
    return { meta: toMeta(data.sheet), warnings: data.warnings };
  }
}

export function toMeta(sheet: SheetSummary): SheetMeta {
  return {
    id: sheet.id,
    name: sheet.name,
    createdAt: Date.parse(sheet.createdAt),
    updatedAt: Date.parse(sheet.updatedAt),
    canEdit: sheet.canEdit,
    role: sheet.role,
    fileId: sheet.fileId,
    folderId: sheet.folderId,
  };
}
