/**
 * WeldStash "AI first": `/api/stash-assistant/*` (Rust only,
 * `rust/modules/stash/src/assistant`). What needs a person today, the
 * questions behind it, what to buy, the picking rounds, the warehouse map,
 * counting and receiving on a phone, answers about the stock, and what the
 * assistant did and may do. Every answer is `{ data }`.
 *
 * Money and measured quantities are numbers here (they are only shown);
 * dates are `YYYY-MM-DD`, moments ISO 8601.
 */

import { z } from 'zod';
import type { AssistantAnswer, AssistantDone, AssistantMode, AssistantReading } from './app-assistant';
import { assistantModeSchema } from './app-assistant';

/** A product (or one variant of it) as every screen shows it. */
export interface StashItem {
  productId: string;
  variantId: string | null;
  name: string;
  sku: string | null;
  imageUrl: string | null;
}

// ── What I may do ───────────────────────────────────────────────────────────

export const STASH_TASKS = ['smallCounts', 'oldestFirst'] as const;
export type StashTask = (typeof STASH_TASKS)[number];
export const STASH_AREAS = ['stock', 'buying', 'shipping'] as const;
export type StashArea = (typeof STASH_AREAS)[number];

export interface StashAssistantSettings {
  tasks: Record<StashTask, AssistantMode>;
  /** The biggest count difference booked without asking, per product, in `currency`. */
  limits: { countValue: number };
  people: Record<StashArea, string[]>;
  /** After so many days a question is for everybody. */
  fallbackDays: number;
  currency: string;
}

export const updateStashAssistantSettingsSchema = z.object({
  tasks: z.partialRecord(z.enum(STASH_TASKS), assistantModeSchema).optional(),
  limits: z.object({ countValue: z.number().min(0).max(1000).optional() }).optional(),
  people: z.partialRecord(z.enum(STASH_AREAS), z.array(z.string()).max(20)).optional(),
  fallbackDays: z.number().int().min(0).max(30).optional(),
});
export type UpdateStashAssistantSettingsInput = z.infer<typeof updateStashAssistantSettingsSchema>;

// ── Today ───────────────────────────────────────────────────────────────────

export interface StashToday {
  /** Orders that can go out now; `null` without `picklists:read`. */
  shipping: { toPick: number; toPack: number; rounds: number; minutes: number } | null;
  /** What runs out before a new delivery could be here; `null` without `inventory:read` or before the planner ran. */
  buying: {
    products: number;
    suppliers: number;
    total: number;
    currency: string;
    /** The first five to run out, soonest first, with how many days of stock are left. */
    soonest: Array<StashItem & { daysLeft: number }>;
  } | null;
  questions: { count: number; first: StashQuestion | null } | null;
  /** Purchase orders expected today or overdue. */
  deliveries: Array<{ id: string; poNumber: string; supplierName: string | null; expectedDate: string; units: number; lines: Array<{ name: string; quantity: number }> }>;
  done: { count: number; latest: StashDone[] };
  /** No warehouse, product or stock yet: Today shows how to start instead. */
  empty: boolean;
}

// ── Questions ───────────────────────────────────────────────────────────────

interface QuestionBase {
  /** Stable for as long as the question stands. */
  id: string;
  area: StashArea;
  item: StashItem | null;
  /** When it came up. */
  since: string;
  /** Meant for the caller (by the settings), or waited long enough. */
  mine: boolean;
}

/** A count found another number than the books. */
export interface CountQuestion extends QuestionBase {
  kind: 'count_difference';
  item: StashItem;
  locationCode: string | null;
  expected: number;
  counted: number;
  difference: number;
  /** What the difference costs; `null` without a cost price. */
  value: number | null;
  currency: string;
  countedAt: string;
  countedByName: string | null;
  /** What moved since the count before, to help see why. */
  movedSince: { date: string; picked: number; received: number } | null;
}

/** Newer stock is picked while older stock expires. */
export interface ExpiryQuestion extends QuestionBase {
  kind: 'expires_first';
  item: StashItem;
  inStock: number;
  expiring: number;
  expiresOn: string;
  /** Where the old stock is, and where pickers go now. */
  expiringLocationCode: string | null;
  otherLocationCode: string | null;
}

/** A parcel that had no scan for days. */
export interface ParcelQuestion extends QuestionBase {
  kind: 'parcel_still';
  item: null;
  parcelId: string;
  orderId: string | null;
  orderNumber: string | null;
  customerName: string | null;
  customerEmail: string | null;
  city: string | null;
  carrier: string | null;
  trackingNumber: string | null;
  trackingUrl: string | null;
  lastScanAt: string | null;
  expectedOn: string | null;
  daysStill: number;
}

/** A purchase order that should have been here. */
export interface LateDeliveryQuestion extends QuestionBase {
  kind: 'late_delivery';
  item: null;
  purchaseOrderId: string;
  poNumber: string;
  supplierName: string | null;
  supplierEmail: string | null;
  expectedDate: string;
  daysLate: number;
  /** Products of it that run out while waiting. */
  runsOut: StashItem[];
}

export type StashQuestion = CountQuestion | ExpiryQuestion | ParcelQuestion | LateDeliveryQuestion;

/**
 * - `count_difference`: `write_off` (books what was counted), `count_again`
 * - `expires_first`: `oldest_first`, `leave`
 * - `parcel_still`: `wait` (asked again tomorrow), `handled`
 * - `late_delivery`: `new_date` (`date`), `wait`, `handled`
 */
export const STASH_ANSWERS = ['write_off', 'count_again', 'oldest_first', 'leave', 'wait', 'handled', 'new_date'] as const;
export type StashAnswerHow = (typeof STASH_ANSWERS)[number];

export const answerStashQuestionSchema = z.object({
  how: z.enum(STASH_ANSWERS),
  /** Why the stock is off, in the person's words. */
  note: z.string().max(500).optional(),
  /** `new_date`: when it comes now. */
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  /** From now on without asking: up to `countValue` for a count, always for expiry dates. Needs the settings permission. */
  remember: z.boolean().optional(),
  countValue: z.number().min(0).max(1000).optional(),
});
export type AnswerStashQuestionInput = z.infer<typeof answerStashQuestionSchema>;
export interface StashAnswerResult {
  id: string;
  how: StashAnswerHow;
  /** The Done row that takes it back, when it can be. */
  doneId: string | null;
}
export type StashReading = AssistantReading<StashAnswerHow>;

export const messageDraftSchema = z.object({
  to: z.enum(['customer', 'carrier', 'supplier']),
  locale: z.string().max(10).optional(),
});
export type MessageDraftInput = z.infer<typeof messageDraftSchema>;
/** A message to read and send from the person's own mail; nothing is sent by the server. */
export interface MessageDraft {
  to: string | null;
  subject: string;
  body: string;
}

// ── Buying ──────────────────────────────────────────────────────────────────

export interface BuyingLine {
  planId: string;
  item: StashItem;
  onHand: number;
  perDay: number;
  /** `null`: it doesn't run out in sight. Today or before is sold out. */
  runsOutOn: string | null;
  quantity: number;
  minOrderQty: number | null;
  orderMultiple: number | null;
  unitCost: number | null;
  /** How long `quantity` lasts. */
  enoughForDays: number | null;
  arrivesOn: string;
  /** Days between running out and the delivery: positive is sold out for so long. */
  gapDays: number | null;
}

export interface BuyingSupplier {
  supplierId: string;
  name: string;
  currency: string;
  promisedDays: number | null;
  /** The average of what the last deliveries took; `null` with fewer than two. */
  actualDays: number | null;
  minimumOrderValue: number | null;
  lines: BuyingLine[];
}

/** One product that another supplier could bring sooner or cheaper. */
export interface BuyingChoice {
  planId: string;
  item: StashItem;
  current: BuyingOption;
  other: BuyingOption;
  /** Why it is worth asking. */
  reason: 'sooner' | 'cheaper';
}
export interface BuyingOption {
  productSupplierId: string;
  supplierId: string;
  supplierName: string;
  unitCost: number | null;
  currency: string;
  days: number;
  minOrderQty: number | null;
  /** Days sold out when bought here now. */
  soldOutDays: number;
}

export interface StashBuying {
  suppliers: BuyingSupplier[];
  /** Suggestions without a supplier. */
  withoutSupplier: BuyingLine[];
  choice: BuyingChoice | null;
  /** Products that have enough for now, and the first of them to need an order. */
  canWait: { count: number; soonest: Array<{ item: StashItem; onHand: number; perDay: number; runsOutOn: string | null; orderAround: string | null }> };
  /** When the planner last ran; `null` when replenishment is off. */
  plannedAt: string | null;
  enabled: boolean;
}

/** Buy a product at another supplier from now on (sets the preferred supplier and the plan). */
export const chooseSupplierSchema = z.object({ planId: z.string().min(1).max(30), productSupplierId: z.string().min(1).max(30) });
export type ChooseSupplierInput = z.infer<typeof chooseSupplierSchema>;
export const keepSupplierSchema = z.object({ planId: z.string().min(1).max(30) });
export type KeepSupplierInput = z.infer<typeof keepSupplierSchema>;

// ── Stock and what happens next ─────────────────────────────────────────────

export type StockState = 'sold_out' | 'order_now' | 'on_its_way' | 'expires' | 'watch' | 'standing_still' | 'fine';

export interface StockRow {
  item: StashItem;
  locationCodes: string[];
  /** On the shelf and not promised to an order. */
  free: number;
  daysLeft: number | null;
  state: StockState;
  /** The number and date `state` is about: units to order, arriving or expiring. */
  quantity: number | null;
  date: string | null;
}

export interface ListStockQuery {
  view?: 'needs' | 'all';
  search?: string;
  cursor?: string;
  limit?: number;
}

export interface StockAhead extends StockRow {
  onShelf: number;
  forOrders: number;
  onItsWay: number;
  perDay: number;
  /** The next 30 days, day by day. `without` leaves out what is on its way or suggested. */
  ahead: Array<{ date: string; expected: number; without: number }>;
  arrivals: Array<{ date: string; quantity: number; kind: 'ordered' | 'suggested'; purchaseOrderId: string | null; supplierName: string | null }>;
  runsOutOn: string | null;
  runsOutWithout: string | null;
  history: Array<{ id: string; at: string; kind: 'received' | 'picked' | 'counted' | 'moved' | 'returned' | 'adjusted' | 'reserved'; quantity: number; note: string | null; userName: string | null; reference: string | null }>;
}

// ── Picking rounds ──────────────────────────────────────────────────────────

export interface RoundOrder {
  orderId: string;
  orderNumber: string;
  customerName: string | null;
  city: string | null;
  items: Array<{ name: string; quantity: number }>;
  carrier: string | null;
  boxName: string | null;
}

export interface Round {
  /** `proposed:<n>` until it is started, then the round's own id. */
  id: string;
  number: number;
  status: 'proposed' | 'picking' | 'picked';
  kind: 'small' | 'fragile' | 'heavy' | 'mixed';
  orders: RoundOrder[];
  stops: number;
  minutes: number;
  assignedToName: string | null;
}

export type LeftOutReason = 'approval' | 'rejected' | 'unpaid' | 'no_stock' | 'address' | 'no_product';

export interface StashRounds {
  warehouse: { id: string; name: string } | null;
  rounds: Round[];
  leftOut: Array<{ orderId: string; orderNumber: string; customerName: string | null; reason: LeftOutReason; /** `no_stock`: the product, and when it is expected. */ itemName: string | null; expectedOn: string | null }>;
  /** Picked and waiting at the packing table. */
  toPack: number;
  sentToday: number;
}

export const startRoundSchema = z.object({ orderIds: z.array(z.string().min(1).max(30)).min(1).max(20), warehouseId: z.string().max(30).optional() });
export type StartRoundInput = z.infer<typeof startRoundSchema>;

/** A started round, as the phone walks it. */
export interface RoundWalk {
  id: string;
  number: number;
  boxes: Array<{ number: number; pickListId: string; orderId: string; orderNumber: string; customerName: string | null }>;
  stops: Array<{
    /** The first line's id: a stop is one product in one bin. */
    id: string;
    locationCode: string | null;
    item: StashItem & { barcode: string | null };
    lotNumber: string | null;
    expiresOn: string | null;
    quantity: number;
    done: boolean;
    /** What goes in each box, by pick-list line (`POST /pick-lists/:id/items/:itemId/pick`). */
    lines: Array<{ box: number; pickListId: string; itemId: string; quantity: number; picked: number; short: number; /** Written down already; it can't be picked again. */ done: boolean }>;
  }>;
}

// ── Packing ─────────────────────────────────────────────────────────────────

export interface PackingQueueItem {
  pickListId: string;
  orderId: string | null;
  orderNumber: string | null;
  customerName: string | null;
  boxNumber: number | null;
  roundNumber: number | null;
  items: number;
}

export interface PackingAdvice {
  pickListId: string;
  orderNumber: string | null;
  customerName: string | null;
  address: { lines: string[]; country: string | null } | null;
  items: Array<{ itemId: string; item: StashItem & { barcode: string | null }; quantity: number; fragile: boolean }>;
  /** The smallest active box everything fits in; `null` when sizes are missing. */
  box: { id: string; name: string; length: number; width: number; height: number; unit: string } | null;
  boxReason: 'fits' | 'no_sizes' | 'too_big' | 'no_boxes';
  otherBoxes: Array<{ id: string; name: string; length: number; width: number; height: number; unit: string }>;
  weight: number | null;
  weightUnit: 'kg';
}

// ── The warehouse ───────────────────────────────────────────────────────────

export interface MapBin {
  id: string;
  code: string;
  aisle: string;
  rack: string | null;
  shelf: string | null;
  bin: string | null;
  sequence: number | null;
  units: number;
  items: StashItem[];
  /** Times picked from in the last 30 days. */
  picks: number;
  lastCountedOn: string | null;
}

export interface MoveIdea {
  id: string;
  item: StashItem;
  from: { id: string; code: string };
  to: { id: string; code: string };
  quantity: number;
  /** Picks in 30 days. */
  picks: number;
}

export interface WarehouseMap {
  warehouse: { id: string; name: string } | null;
  warehouses: Array<{ id: string; name: string }>;
  bins: MapBin[];
  binsInUse: number;
  picksYesterday: number;
  lastCountedAll: string | null;
  /** The bins of the round being walked, in order. */
  walk: string[];
  moves: MoveIdea[];
}
export const answerMoveSchema = z.object({ how: z.enum(['moved', 'leave']) });
export type AnswerMoveInput = z.infer<typeof answerMoveSchema>;

// ── Counting ────────────────────────────────────────────────────────────────

export interface CountRound {
  id: string;
  countNumber: string;
  warehouseName: string | null;
  /** Never says what the books expect: it is a blind count. */
  lines: Array<{ id: string; locationCode: string | null; item: StashItem & { barcode: string | null }; lotNumber: string | null; counted: number | null }>;
}
export interface CountIdeas {
  /** Counts that are open. */
  open: Array<{ id: string; countNumber: string; lines: number; counted: number }>;
  /** Bins worth counting now: often picked, long not counted. */
  bins: Array<{ locationId: string; code: string; products: number; lastCountedOn: string | null }>;
}
export const startCountSchema = z.object({
  warehouseId: z.string().max(30).optional(),
  locationIds: z.array(z.string().max(30)).max(50).optional(),
  productIds: z.array(z.string().max(30)).max(50).optional(),
});
export type StartCountInput = z.infer<typeof startCountSchema>;
export const countLineSchema = z.object({ counted: z.number().int().min(0).max(1_000_000) });
export type CountLineInput = z.infer<typeof countLineSchema>;
/** `right`: as the books say; `booked`: a small difference, booked by the rule; `question`: a person decides. */
export interface CountLineResult {
  id: string;
  counted: number;
  outcome: 'right' | 'booked' | 'question';
}

// ── A delivery ──────────────────────────────────────────────────────────────

export const readSlipSchema = z.object({
  /** `image/jpeg`, `image/png`, `image/webp` or `application/pdf`. */
  mime: z.string().max(100),
  /** The file, base64, at most 10 MB. */
  data: z.string().min(1).max(14_000_000),
  /** The order it belongs to; without it the slip's own number and supplier find it. */
  purchaseOrderId: z.string().max(30).optional(),
});
export type ReadSlipInput = z.infer<typeof readSlipSchema>;
export interface ReadSlip {
  purchaseOrder: { id: string; poNumber: string; supplierName: string | null } | null;
  /** Orders it could be, when it isn't clear. */
  candidates: Array<{ id: string; poNumber: string; supplierName: string | null }>;
  slipNumber: string | null;
  lines: Array<{
    lineId: string;
    item: StashItem | null;
    name: string;
    /** Still to come on the order. */
    expected: number;
    /** What the slip says; `null`: not on it. */
    onSlip: number | null;
    locationCode: string | null;
  }>;
  /** On the slip but not on the order. */
  unknown: Array<{ text: string; quantity: number | null }>;
}

// ── Answers about the stock ─────────────────────────────────────────────────

export const STASH_ANALYSES = ['ran_out', 'late_suppliers', 'standing_still', 'count_differences', 'picking_speed', 'stock_value'] as const;
export type StashAnalysis = (typeof STASH_ANALYSES)[number];
/**
 * What came out, per analysis:
 * - `ran_out`: `late_supplier` (product, supplier, promised, actual, times), `sold_faster` (product, times), `not_ordered` (product, times), `never`
 * - `late_suppliers`: `late` (supplier, promised, actual), `on_time`, `no_deliveries`
 * - `standing_still`: `stands` (count, value), `none`
 * - `count_differences`: `differences` (count, value), `none`
 * - `picking_speed`: `speed` (perHour, change), `none`
 * - `stock_value`: `value` (value, change), `none`
 *
 * `figures` codes and the `values` of each row, in order:
 * - `ran_out`: times, products; rows per product [times ran out, last date], `detail` is the cause
 * - `late_suppliers`: deliveries, late; rows [deliveries, late, promised days, actual days]
 * - `standing_still`: value, units; rows [units, value, last picked date]
 * - `count_differences`: counted, differences, value; rows [times, units off (signed), value]
 * - `picking_speed`: per_hour, units, lists; rows per picker [lists, units, per hour]
 * - `stock_value`: value, units, without_cost (units with no cost price); rows [units, unit cost, value]
 *
 * `change` is in percent; `params` and row values are `null` when unknown.
 */
export type StashFinding =
  | 'late_supplier' | 'sold_faster' | 'not_ordered' | 'never' | 'late' | 'on_time' | 'no_deliveries'
  | 'stands' | 'differences' | 'speed' | 'value' | 'none';
export type StashAnswer = AssistantAnswer<StashAnalysis, StashFinding>;

// ── Done for you ────────────────────────────────────────────────────────────

/**
 * - `booked_count` (product, location, expected, counted, value) because `small_difference`
 * - `oldest_first` (count: pick lists it changed) because `expiry_rule`
 * - `answered_count`, `answered_expiry`, `moved_bin`, `chose_supplier`: a person's answer, kept so it can be taken back; because `you_said`
 */
export type StashDoneWhat = 'booked_count' | 'oldest_first' | 'answered_count' | 'answered_expiry' | 'moved_bin' | 'chose_supplier';
export type StashDoneWhy = 'small_difference' | 'expiry_rule' | 'you_said';
export type StashDone = AssistantDone<StashDoneWhat, StashDoneWhy>;
