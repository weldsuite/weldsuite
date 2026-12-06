/**
 * CSV for the WeldBound import: an RFC 4180 parser (quoted fields, doubled
 * quotes, line breaks inside quotes, CRLF/LF/CR), delimiter detection, a guess
 * at which column holds what, and the conversion into import rows. The file is
 * read in the browser; only the rows the screen builds here are sent.
 */

import type { BoundImportRow } from '@weldsuite/app-api-client/schemas/bound';
import { BOUND_MAX_IMPORT_ROWS_PER_CALL } from '@weldsuite/app-api-client/schemas/bound';

export type CsvDelimiter = ',' | ';' | '\t';

const DELIMITERS: readonly CsvDelimiter[] = [',', ';', '\t'];

/** The delimiter used most on the first line outside quotes; a comma when there is none. */
export function detectDelimiter(text: string): CsvDelimiter {
  const counts = new Map<CsvDelimiter, number>(DELIMITERS.map((d) => [d, 0]));
  let inQuotes = false;
  for (const ch of text) {
    if (ch === '"') inQuotes = !inQuotes;
    else if (!inQuotes && (ch === '\n' || ch === '\r')) break;
    else if (!inQuotes && DELIMITERS.includes(ch as CsvDelimiter)) {
      counts.set(ch as CsvDelimiter, (counts.get(ch as CsvDelimiter) ?? 0) + 1);
    }
  }
  let best: CsvDelimiter = ',';
  let bestCount = 0;
  for (const d of DELIMITERS) {
    const n = counts.get(d) ?? 0;
    if (n > bestCount) {
      best = d;
      bestCount = n;
    }
  }
  return best;
}

/** Walks CSV text one character at a time, building rows of cells. */
class CsvReader {
  private readonly rows: string[][] = [];
  private row: string[] = [];
  private cell = '';
  private inQuotes = false;
  private cellStarted = false;

  constructor(private readonly delimiter: CsvDelimiter) {}

  /** Reads `ch`, with `next` the character after it (`''` at the end); returns how many characters it used. */
  read(ch: string, next: string): number {
    return this.inQuotes ? this.readQuoted(ch, next) : this.readPlain(ch, next);
  }

  /** The rows, once the whole text is read. A final line without a line break counts. */
  finish(): string[][] {
    if (this.cellStarted || this.cell !== '' || this.row.length > 0) this.endRow();
    return this.rows;
  }

  private readQuoted(ch: string, next: string): number {
    if (ch !== '"') {
      this.cell += ch;
      return 1;
    }
    if (next === '"') {
      this.cell += '"';
      return 2;
    }
    this.inQuotes = false;
    return 1;
  }

  private readPlain(ch: string, next: string): number {
    if (ch === '"' && !this.cellStarted) {
      this.inQuotes = true;
      this.cellStarted = true;
    } else if (ch === this.delimiter) {
      this.endCell();
    } else if (ch === '\n') {
      this.endRow();
    } else if (ch === '\r') {
      this.endRow();
      return next === '\n' ? 2 : 1;
    } else {
      this.cell += ch;
      this.cellStarted = true;
    }
    return 1;
  }

  private endCell() {
    this.row.push(this.cell);
    this.cell = '';
    this.cellStarted = false;
  }

  private endRow() {
    this.endCell();
    if (!(this.row.length === 1 && this.row[0] === '')) this.rows.push(this.row);
    this.row = [];
  }
}

/**
 * Parses CSV text into rows of cells. A leading byte order mark is dropped,
 * completely empty lines are skipped, and a final line without a line break
 * counts. An unterminated quote takes the rest of the text as one cell.
 */
export function parseCsv(input: string, delimiter: CsvDelimiter = detectDelimiter(input)): string[][] {
  const text = input.charCodeAt(0) === 0xfeff ? input.slice(1) : input;
  const reader = new CsvReader(delimiter);
  for (let i = 0; i < text.length; ) i += reader.read(text.charAt(i), text.charAt(i + 1));
  return reader.finish();
}

/** Column indexes per field; `null` = not imported. */
export interface ImportMapping {
  email: number | null;
  firstName: number | null;
  lastName: number | null;
  tags: number | null;
}

export const EMPTY_MAPPING: ImportMapping = { email: null, firstName: null, lastName: null, tags: null };

const normalise = (header: string) => header.toLowerCase().replace(/[^a-z0-9]/g, '');

const HEADER_NAMES: Record<keyof ImportMapping, readonly string[]> = {
  email: ['email', 'emailaddress', 'mail', 'emailadres', 'correo', 'courriel'],
  firstName: ['firstname', 'first', 'givenname', 'forename', 'voornaam', 'nombre', 'prenom'],
  lastName: ['lastname', 'last', 'surname', 'familyname', 'achternaam', 'apellido', 'nom', 'nomdefamille'],
  tags: ['tags', 'tag', 'labels', 'label'],
};

/** Picks the first column whose header looks like each field. A column is used for one field only. */
export function guessMapping(headers: readonly string[]): ImportMapping {
  const normalised = headers.map(normalise);
  const taken = new Set<number>();
  const mapping: ImportMapping = { ...EMPTY_MAPPING };
  (Object.keys(HEADER_NAMES) as (keyof ImportMapping)[]).forEach((field) => {
    const index = normalised.findIndex((h, i) => !taken.has(i) && HEADER_NAMES[field].includes(h));
    if (index >= 0) {
      mapping[field] = index;
      taken.add(index);
    }
  });
  return mapping;
}

// A pragmatic check; the server validates again and is the one that decides.
const EMAIL_PATTERN = /^[^\s@]+@[^\s@.]+(\.[^\s@.]+)+$/;

export function isPlausibleEmail(value: string): boolean {
  return value.length <= 320 && EMAIL_PATTERN.test(value);
}

/** `a; b, c` becomes `['a', 'b', 'c']`, without empty entries or duplicates. */
export function splitTags(value: string): string[] {
  return Array.from(
    new Set(
      value
        .split(/[;,|]/)
        .map((tag) => tag.trim())
        .filter(Boolean),
    ),
  );
}

export interface PreparedImportRow {
  /** 1-based line number in the file (the header is line 1). */
  line: number;
  row: BoundImportRow;
}

export interface RejectedImportRow {
  line: number;
  reason: 'missingEmail' | 'invalidEmail' | 'duplicate';
  value: string;
}

export interface PreparedImport {
  rows: PreparedImportRow[];
  rejected: RejectedImportRow[];
}

function cellAt(record: readonly string[], index: number | null): string {
  return index === null ? '' : (record[index] ?? '').trim();
}

/**
 * Turns the data rows (the file without its header line) into import rows.
 * Rows without a plausible email and repeated addresses stay out and are
 * reported, so the person who made the file can fix it.
 */
export function prepareImportRows(records: readonly (readonly string[])[], mapping: ImportMapping): PreparedImport {
  const rows: PreparedImportRow[] = [];
  const rejected: RejectedImportRow[] = [];
  const seen = new Set<string>();
  records.forEach((record, index) => {
    const line = index + 2;
    const email = cellAt(record, mapping.email);
    if (email === '') {
      rejected.push({ line, reason: 'missingEmail', value: '' });
      return;
    }
    if (!isPlausibleEmail(email)) {
      rejected.push({ line, reason: 'invalidEmail', value: email });
      return;
    }
    const key = email.toLowerCase();
    if (seen.has(key)) {
      rejected.push({ line, reason: 'duplicate', value: email });
      return;
    }
    seen.add(key);
    const row: BoundImportRow = { email };
    const firstName = cellAt(record, mapping.firstName);
    const lastName = cellAt(record, mapping.lastName);
    const tags = splitTags(cellAt(record, mapping.tags));
    if (firstName) row.firstName = firstName.slice(0, 255);
    if (lastName) row.lastName = lastName.slice(0, 255);
    if (tags.length > 0) row.tags = tags;
    rows.push({ line, row });
  });
  return { rows, rejected };
}

/** Splits into batches of at most `size` (and never above the API limit). */
export function chunk<T>(items: readonly T[], size: number = BOUND_MAX_IMPORT_ROWS_PER_CALL): T[][] {
  const step = Math.max(1, Math.min(size, BOUND_MAX_IMPORT_ROWS_PER_CALL));
  const batches: T[][] = [];
  for (let i = 0; i < items.length; i += step) batches.push(items.slice(i, i + step));
  return batches;
}
