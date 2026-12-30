import { getTranslations } from '@/lib/i18n';
import { humanizeToolName } from '@/components/weldagent/chat/chat-message';
import { humanizeKey } from './labels';

/** Rows of cells listed at most; the spreadsheet shows them all. */
const MAX_ROWS = 8;
/** `2B` is no cell; `E3`, `$E$3` and `E3:F9` start at one. */
const START_CELL = /^\$?([A-Z]{1,3})\$?(\d{1,7})/;

type Args = Record<string, unknown>;

const own = (texts: object, key: string): string | undefined =>
  Object.hasOwn(texts, key) ? (texts as Record<string, string>)[key] : undefined;

const isRows = (value: unknown): value is unknown[][] =>
  Array.isArray(value) && value.length > 0 && value.every(Array.isArray);

const columnNumber = (name: string) => [...name].reduce((sum, letter) => sum * 26 + letter.charCodeAt(0) - 64, 0);

function columnName(column: number): string {
  let name = '';
  for (let left = column; left > 0; left = Math.floor((left - 1) / 26)) {
    name = String.fromCharCode(65 + ((left - 1) % 26)) + name;
  }
  return name;
}

/** The cells a write fills: it says where it starts, the values say how far it goes. */
function writtenCells(args: Args): string | null {
  const start = START_CELL.exec(typeof args.range === 'string' ? args.range.replace(/^.*!/, '').toUpperCase() : 'A1');
  if (!start || !isRows(args.values)) return null;
  const [, column, row] = start;
  const width = Math.max(1, ...args.values.map((cells) => cells.length));
  const last = `${columnName(columnNumber(column) + width - 1)}${Number(row) + args.values.length - 1}`;
  const first = `${column}${row}`;
  return first === last ? first : `${first}:${last}`;
}

/** What tells two of the same action apart: the name of the record, or the cells. */
function subjectOf(args: Args): string | null {
  const cells = isRows(args.values) && 'spreadsheetId' in args ? writtenCells(args) : null;
  if (cells) return cells;
  const name = [args.name, args.title, args.subject].find((value) => typeof value === 'string' && value.trim());
  return typeof name === 'string' ? `“${name.trim()}”` : null;
}

/** An action that asks for approval, in the person's language: `make a spreadsheet: “Costs”`. */
export function approvalAction(toolName: string, args: unknown): string {
  const { actions } = getTranslations('common').agents.detail.approvals;
  const action = own(actions, toolName) ?? humanizeToolName(toolName).toLowerCase();
  const subject = args && typeof args === 'object' ? subjectOf(args as Args) : null;
  return subject ? `${action}: ${subject}` : action;
}

function cellText(value: unknown): string {
  if (value === null || value === undefined) return '';
  return typeof value === 'object' ? JSON.stringify(value) : String(value);
}

function valueText(value: unknown): string {
  if (!isRows(value)) return cellText(value) || '—';
  const rows = value.slice(0, MAX_ROWS).map((cells) => cells.map(cellText).join(' · '));
  return (value.length > MAX_ROWS ? [...rows, '…'] : rows).join('\n');
}

/** What the action was given, without the ids only the tools understand. */
export function approvalDetails(args: unknown): { key: string; label: string; value: string }[] {
  if (!args || typeof args !== 'object') return [];
  const { fields } = getTranslations('common').agents.detail.approvals;
  return Object.entries(args)
    .filter(([key]) => !/(?:^id|Ids?|_ids?)$/.test(key))
    .map(([key, value]) => ({
      key,
      label: own(fields, key) ?? humanizeKey(key),
      value: (key === 'range' && writtenCells(args as Args)) || valueText(value),
    }));
}
