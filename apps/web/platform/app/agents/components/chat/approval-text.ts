import { getTranslations } from '@/lib/i18n';
import { humanizeToolName } from '@/components/weldagent/chat/chat-message';
import { humanizeKey } from './labels';

/** Rows of cells listed at most; the spreadsheet shows them all. */
const MAX_ROWS = 8;
/** `2B` is no cell; `E3`, `$E$3` and `E3:F9` start at one. */
const START_CELL = /^\$?([A-Z]{1,3})\$?(\d{1,7})/;

/** What an empty value or cell reads as. */
const EMPTY = '—';
/** Arguments that say how the agent works, not what it does. */
const INTERNAL = new Set(['proposal']);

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

/** Which of the chat's items an action changes, by the argument that names it. */
const ITEM_KEYS = ['spreadsheetId', 'presentationId', 'boardId'] as const;

/** An item the chat knows by name. */
export type NamedItem = { id: string; title?: string };

function itemName(args: Args, items: readonly NamedItem[]): string | null {
  const id = ITEM_KEYS.map((key) => args[key]).find((value) => typeof value === 'string');
  return items.find((item) => item.id === id)?.title?.trim() || null;
}

/** What tells two of the same action apart: the name of the record, or the cells. */
function subjectOf(args: Args, items: readonly NamedItem[]): string | null {
  const item = itemName(args, items);
  const cells = isRows(args.values) && 'spreadsheetId' in args ? writtenCells(args) : null;
  if (cells) return item ? `“${item}”, ${cells}` : cells;
  if (item) return `“${item}”`;
  const name = [args.name, args.title, args.subject].find((value) => typeof value === 'string' && value.trim());
  return typeof name === 'string' ? `“${name.trim()}”` : null;
}

/** An action that asks for approval, in the person's language: `make a spreadsheet: “Costs”`. */
export function approvalAction(toolName: string, args: unknown, items: readonly NamedItem[] = []): string {
  const { actions } = getTranslations('common').agents.detail.approvals;
  const action = own(actions, toolName) ?? humanizeToolName(toolName).toLowerCase();
  const subject = args && typeof args === 'object' ? subjectOf(args as Args, items) : null;
  return subject ? `${action}: ${subject}` : action;
}

function cellText(value: unknown): string {
  if (value === null || value === undefined) return '';
  return typeof value === 'object' ? JSON.stringify(value) : String(value);
}

/** One row of cells; an empty one reads as empty, not as a row of dots. */
function rowText(cells: unknown[]): string {
  const texts = cells.map((cell) => cellText(cell) || EMPTY);
  return texts.every((text) => text === EMPTY) ? EMPTY : texts.join(' · ');
}

/** The words a board or a deck gets: every title and text in what the agent describes. */
function wordsIn(value: unknown): string[] {
  if (!value || typeof value !== 'object') return [];
  return Object.entries(value).flatMap(([key, inner]) => {
    if (typeof inner !== 'string') return wordsIn(inner);
    const words = key === 'title' || key === 'text' ? inner.trim() : '';
    return words ? [words] : [];
  });
}

function valueText(value: unknown): string {
  if (!isRows(value)) return cellText(value) || EMPTY;
  const rows = value.slice(0, MAX_ROWS).map(rowText);
  return (value.length > MAX_ROWS ? [...rows, '…'] : rows).join('\n');
}

/** What the action was given, without the ids only the tools understand. */
export function approvalDetails(args: unknown): { key: string; label: string; value: string }[] {
  if (!args || typeof args !== 'object') return [];
  const { fields } = getTranslations('common').agents.detail.approvals;
  return Object.entries(args)
    .filter(([key]) => !INTERNAL.has(key) && !/(?:^id|Ids?|_ids?)$/.test(key))
    .map(([key, value]) => ({
      key,
      label: own(fields, key) ?? humanizeKey(key),
      value: (key === 'range' && writtenCells(args as Args)) || (key === 'content' && wordsIn(value).join('\n')) || valueText(value),
    }));
}
