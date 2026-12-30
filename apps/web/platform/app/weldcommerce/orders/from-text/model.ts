/**
 * The draft of an order read from someone's words: what is still to be asked,
 * the marks in their text, and the order that is placed. Pure functions.
 */
import type { ChangeOrderIdeaInput, OrderIdea, OrderIdeaChange, OrderIdeaLine, ShopItem } from '@weldsuite/app-api-client/schemas/commerce-assistant';
import type { OrderInput } from '@/hooks/queries/use-commerce-orders-queries';

export interface DraftLine {
  key: string;
  /** Their words; empty for a line added by a change in words. */
  quote: string;
  item: ShopItem | null;
  candidates: ShopItem[];
  sure: boolean;
  because: OrderIdeaLine['because'];
  quantity: number;
  unitPrice: number | null;
  free: number | null;
}

export interface DraftCustomer {
  kind: 'company' | 'person' | 'name';
  id: string | null;
  name: string;
  email: string | null;
}

export interface Draft {
  idea: OrderIdea;
  customer: DraftCustomer | null;
  lines: DraftLine[];
}

export function toDraft(idea: OrderIdea): Draft {
  return {
    idea,
    customer: idea.customer
      ? { kind: idea.customer.kind, id: idea.customer.id, name: idea.customer.name, email: idea.customer.email }
      : null,
    lines: idea.lines.map((line, index) => ({ ...line, key: `line-${index}` })),
  };
}

export type Pending = { kind: 'customer' } | { kind: 'line'; line: DraftLine } | { kind: 'ready' } | { kind: 'empty' };

/** What to ask next: the customer first, then each line that is not certain. */
export function nextQuestion(draft: Draft): Pending {
  if (!draft.customer) return { kind: 'customer' };
  const unsure = draft.lines.find((line) => !line.sure || !line.item);
  if (unsure) return { kind: 'line', line: unsure };
  return draft.lines.length > 0 ? { kind: 'ready' } : { kind: 'empty' };
}

export function withItem(line: DraftLine, item: ShopItem): DraftLine {
  // Another product than the one the price and stock were read for.
  const same = line.item?.productId === item.productId && line.item.variantId === item.variantId;
  return { ...line, item, sure: true, unitPrice: same ? line.unitPrice : null, free: same ? line.free : null, because: same ? line.because : null };
}

/** The lines a change in words is about: those with a product. */
export function linesToChange(draft: Draft): ChangeOrderIdeaInput['lines'] {
  return draft.lines.flatMap(({ item, quantity, unitPrice }) =>
    item ? [{ productId: item.productId, variantId: item.variantId, name: item.name, quantity, unitPrice }] : [],
  );
}

/** The draft after a change in words. Each line stays itself, also when two are the same product. */
export function withChange(draft: Draft, changed: OrderIdeaChange['lines']): Draft {
  const sent = draft.lines.filter((line) => line.item);
  const taken = new Set(draft.lines.map((line) => line.key));
  let added = 0;
  const newKey = () => {
    do added += 1;
    while (taken.has(`added-${added}`));
    return `added-${added}`;
  };
  const lines = changed.map(({ line, item, quantity, unitPrice }): DraftLine => {
    const before = line === null ? undefined : sent[line];
    if (before) return { ...before, item, quantity, unitPrice };
    return { key: newKey(), quote: '', item, candidates: [], sure: true, because: null, quantity, unitPrice, free: null };
  });
  // Lines without a product were not sent along; they stay.
  return { ...draft, lines: [...lines, ...draft.lines.filter((line) => !line.item)] };
}

export interface Segment {
  text: string;
  /** The line it was read from; `'date'` for the wanted date. */
  mark: string | null;
}

/** Their text, cut around the words each line and the date were read from. */
export function segments(source: string, marks: ReadonlyArray<{ key: string; quote: string }>): Segment[] {
  const found = marks
    .map((mark) => ({ ...mark, start: mark.quote ? source.indexOf(mark.quote) : -1 }))
    .filter((mark) => mark.start >= 0)
    .sort((a, b) => a.start - b.start);
  const out: Segment[] = [];
  let at = 0;
  for (const mark of found) {
    if (mark.start < at) continue;
    if (mark.start > at) out.push({ text: source.slice(at, mark.start), mark: null });
    out.push({ text: mark.quote, mark: mark.key });
    at = mark.start + mark.quote.length;
  }
  if (at < source.length) out.push({ text: source.slice(at), mark: null });
  return out;
}

/** Without VAT, over the lines that have a price. */
export function netTotal(lines: readonly DraftLine[]): number {
  return lines.reduce((sum, line) => sum + Math.round((line.unitPrice ?? 0) * 100) * line.quantity, 0) / 100;
}

/** What `POST /orders` takes. Prices here are without VAT, as the reading gives them. */
export function toOrderInput(draft: Draft, note: string | null): OrderInput {
  const customer = draft.customer;
  return {
    companyId: customer?.kind === 'company' ? customer.id : null,
    personId: customer?.kind === 'person' ? customer.id : null,
    customerName: customer?.name ?? null,
    customerEmail: customer?.email ?? null,
    currency: draft.idea.currency,
    pricesIncludeTax: false,
    items: draft.lines.flatMap((line) =>
      line.item
        ? [
            {
              ...(line.item.variantId ? { variantId: line.item.variantId } : { productId: line.item.productId }),
              quantity: line.quantity,
              // Without a price the catalogue's applies.
              unitPrice: line.unitPrice === null ? null : line.unitPrice.toFixed(2),
            },
          ]
        : [],
    ),
    customerReference: draft.idea.reference,
    customerNote: draft.idea.note,
    internalNote: note,
    status: 'confirmed',
  };
}

/** The largest file the server reads. */
export const MAX_FILE_BYTES = 10 * 1024 * 1024;

export function isReadableFile(type: string): boolean {
  return type === 'application/pdf' || type.startsWith('image/');
}

export function toBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(reader.error ?? new Error('unreadable'));
    reader.onload = () => resolve(String(reader.result).split(',')[1] ?? '');
    reader.readAsDataURL(file);
  });
}
