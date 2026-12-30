/**
 * WeldCommerce "AI first": `/api/commerce-assistant/*` (Rust only,
 * `rust/modules/commerce/src/assistant`). What needs a person today, what
 * happens now with each order, orders from an email, products from a price
 * list, what would help a product, offers, changes to the online store in
 * words, answers about the shop, and what the assistant did and may do.
 * Every answer is `{ data }`.
 *
 * Money is a number in the row's currency (it is only shown); dates are
 * `YYYY-MM-DD`, moments ISO 8601.
 */

import { z } from 'zod';
import type { AssistantAnswer, AssistantDone, AssistantMode, AssistantReading } from './app-assistant';
import { assistantModeSchema } from './app-assistant';

export interface ShopItem {
  productId: string;
  variantId: string | null;
  name: string;
  sku: string | null;
  imageUrl: string | null;
}

// ── What I may do ───────────────────────────────────────────────────────────

export const COMMERCE_TASKS = ['paymentLinks', 'goodCustomers', 'shopAssistant'] as const;
export type CommerceTask = (typeof COMMERCE_TASKS)[number];
export const COMMERCE_AREAS = ['orders', 'products', 'shop'] as const;
export type CommerceArea = (typeof COMMERCE_AREAS)[number];

export interface CommerceAssistantSettings {
  tasks: Record<CommerceTask, AssistantMode>;
  /** `overLimit`: percent a company that always paid on time may go over its approval threshold. */
  limits: { overLimit: number };
  people: Record<CommerceArea, string[]>;
  fallbackDays: number;
}

export const updateCommerceAssistantSettingsSchema = z.object({
  tasks: z.partialRecord(z.enum(COMMERCE_TASKS), assistantModeSchema).optional(),
  limits: z.object({ overLimit: z.number().min(0).max(50).optional() }).optional(),
  people: z.partialRecord(z.enum(COMMERCE_AREAS), z.array(z.string()).max(20)).optional(),
  fallbackDays: z.number().int().min(0).max(30).optional(),
});
export type UpdateCommerceAssistantSettingsInput = z.infer<typeof updateCommerceAssistantSettingsSchema>;

// ── Today ───────────────────────────────────────────────────────────────────

export interface CommerceToday {
  /** Yesterday's orders in the shop's currency; `null` without `orders:read`. */
  yesterday: { revenue: number; orders: number; currency: string; /** Against the average of that weekday in the four weeks before; `null` without them. */ usual: 'higher' | 'normal' | 'lower' | null } | null;
  lastWeek: 'higher' | 'normal' | 'lower' | null;
  /** Orders a person has to look at, and the ones that go on by themselves. */
  orders: { waiting: number; goingOut: number; first: OrderQuestion | null } | null;
  /** Products filled in from a list and waiting to be read. */
  newProducts: { count: number; source: string | null; batchId: string | null } | null;
  /** Products an offer would help. */
  offer: { count: number; first: OfferIdeaRow | null } | null;
  products: { couldDoBetter: number } | null;
  done: { count: number; latest: CommerceDone[] };
  /** No product or channel yet: Today shows how to start instead. */
  empty: boolean;
}

// ── Orders: what happens now ────────────────────────────────────────────────

/** Where an order stands, with what its sentence names. */
export type OrderNow =
  | { code: 'waits_approval' }
  | { code: 'waits_address' }
  | { code: 'waits_payment'; since: string | null }
  | { code: 'payment_failed'; linkSentAt: string | null }
  | { code: 'waits_stock'; itemName: string; expectedOn: string | null }
  | { code: 'unknown_product'; itemName: string }
  | { code: 'ready_to_pick' }
  | { code: 'picking'; round: number | null }
  | { code: 'packing' }
  | { code: 'shipped'; carrier: string | null; trackingUrl: string | null; at: string | null }
  | { code: 'delivered'; at: string | null }
  | { code: 'done' }
  | { code: 'cancelled' }
  | { code: 'refunded' };

export interface OrderNowRow {
  id: string;
  orderNumber: string;
  customerName: string | null;
  city: string | null;
  /** A company buys. */
  business: boolean;
  channelName: string | null;
  source: string | null;
  total: number;
  currency: string;
  createdAt: string;
  now: OrderNow;
  /** It waits for a person. */
  waits: boolean;
}

export interface ListOrdersNowQuery {
  view?: 'open' | 'waiting' | 'done' | 'all';
  search?: string;
  cursor?: string;
  limit?: number;
}
export interface OrderNowCounts {
  open: number;
  waiting: number;
}

interface OrderQuestionBase {
  id: string;
  orderId: string;
  orderNumber: string;
  customerName: string | null;
  customerEmail: string | null;
  total: number;
  currency: string;
  since: string;
  mine: boolean;
}

/** A company order that waits for an approval. */
export interface ApprovalQuestion extends OrderQuestionBase {
  kind: 'approval';
  companyId: string | null;
  companyName: string | null;
  reason: 'buyer_limit' | 'company_threshold';
  /** The limit it passed; `null` when it was taken away since. */
  limit: number | null;
  /** What the company still owes, without this order. */
  open: number;
  creditLimit: number | null;
  invoicesPaid: number;
  /** Average days paid before (+) or after (-) the due date; `null` without paid invoices. */
  paidEarlyDays: number | null;
}
/** An address nothing can be delivered to. */
export interface AddressQuestion extends OrderQuestionBase {
  kind: 'address';
  address: { address1: string | null; address2: string | null; city: string | null; postalCode: string | null; country: string | null };
  problem: 'no_street' | 'no_house_number' | 'no_postal_code' | 'postal_code_format' | 'no_city' | 'no_country';
}
/** A payment that failed, where no new link went out by itself. */
export interface PaymentQuestion extends OrderQuestionBase {
  kind: 'payment_failed';
  failedAt: string | null;
  linkSentAt: string | null;
}
/** An order line whose product nobody knows (a marketplace's own number). */
export interface ProductQuestion extends OrderQuestionBase {
  kind: 'unknown_product';
  orderItemId: string;
  itemName: string;
  itemSku: string | null;
  quantity: number;
  suggestions: ShopItem[];
}
/** Not enough stock for the whole order. */
export interface StockQuestion extends OrderQuestionBase {
  kind: 'no_stock';
  item: ShopItem;
  needed: number;
  free: number;
  expectedOn: string | null;
}
export type OrderQuestion = ApprovalQuestion | AddressQuestion | PaymentQuestion | ProductQuestion | StockQuestion;

/**
 * - `approval`: `approve`, `reject`, `raise_limit` (`amount`: the company's new threshold, and approves)
 * - `address`: `correct` (`address`), `handled`
 * - `payment_failed`: `send_link`, `wait`, `cancel_order`
 * - `unknown_product`: `is_product` (`productId`, `variantId`), `handled`
 * - `no_stock`: `wait`, `handled`
 */
export const ORDER_ANSWERS = ['approve', 'reject', 'raise_limit', 'correct', 'handled', 'send_link', 'wait', 'cancel_order', 'is_product'] as const;
export type OrderAnswerHow = (typeof ORDER_ANSWERS)[number];

export const answerOrderQuestionSchema = z.object({
  how: z.enum(ORDER_ANSWERS),
  amount: z.number().positive().max(100_000_000).optional(),
  address: z
    .object({
      address1: z.string().trim().min(1).max(255),
      address2: z.string().trim().max(255).nullish(),
      city: z.string().trim().min(1).max(100),
      postalCode: z.string().trim().max(20).nullish(),
      country: z.string().trim().length(2),
    })
    .optional(),
  productId: z.string().max(30).optional(),
  variantId: z.string().max(30).nullish(),
  comment: z.string().max(500).optional(),
});
export type AnswerOrderQuestionInput = z.infer<typeof answerOrderQuestionSchema>;
export interface OrderAnswerResult {
  id: string;
  how: OrderAnswerHow;
  orderId: string;
}
export type OrderReading = AssistantReading<OrderAnswerHow>;
export interface CustomerMessage {
  to: string | null;
  subject: string;
  body: string;
}

// ── An order from an email ──────────────────────────────────────────────────

export const orderIdeaSchema = z
  .object({
    text: z.string().trim().max(20_000).optional(),
    /** A PDF or photo of the order, base64, at most 10 MB. */
    file: z.object({ name: z.string().max(255), mime: z.string().max(100), data: z.string().min(1).max(14_000_000) }).optional(),
    /** Who it is from, when the person picked them. */
    companyId: z.string().max(30).optional(),
    personId: z.string().max(30).optional(),
    locale: z.string().max(10).optional(),
  })
  .refine((input) => Boolean(input.text) || input.file !== undefined, { message: 'Paste the order or add a file' });
export type OrderIdeaInput = z.infer<typeof orderIdeaSchema>;

export interface OrderIdeaLine {
  /** The words it was read from, as they are in `sourceText`. */
  quote: string;
  item: ShopItem | null;
  /** Products it could be, when `sure` is false. */
  candidates: ShopItem[];
  sure: boolean;
  /** Why this product: `sku`, `name`, `bought_before` or `only_one`. */
  because: 'sku' | 'name' | 'bought_before' | 'only_one' | null;
  quantity: number;
  /** The price this customer pays, without VAT. */
  unitPrice: number | null;
  free: number | null;
}
/** What was read; nothing is stored until the person places it with `POST /orders`. */
export interface OrderIdea {
  sourceText: string;
  customer: { kind: 'company' | 'person'; id: string; name: string; email: string | null; paymentTermsDays: number | null; open: number | null; creditLimit: number | null } | null;
  customerCandidates: Array<{ kind: 'company' | 'person'; id: string; name: string; email: string | null }>;
  /** Written by someone with this name and address, when it says so. */
  sender: { name: string | null; email: string | null };
  lines: OrderIdeaLine[];
  /** A date they ask for, and the words it is in. */
  wantedBy: { date: string; quote: string } | null;
  /** What to pay by: they asked for an invoice. */
  onInvoice: boolean;
  reference: string | null;
  note: string | null;
  currency: string;
}

export const changeOrderIdeaSchema = z.object({
  /** What to change, like "10% off the bowls". */
  text: z.string().trim().min(1).max(500),
  lines: z
    .array(
      z.object({
        productId: z.string().max(30),
        variantId: z.string().max(30).nullish(),
        name: z.string().max(255),
        quantity: z.number().int().min(1),
        /** `null`: the catalogue's. */
        unitPrice: z.number().min(0).nullable(),
      }),
    )
    .max(200),
  locale: z.string().max(10).optional(),
});
export type ChangeOrderIdeaInput = z.infer<typeof changeOrderIdeaSchema>;
export interface OrderIdeaChange {
  understood: boolean;
  /** `line`: which of the lines sent this was; `null` for one that was added. */
  lines: Array<{ line: number | null; item: ShopItem; quantity: number; unitPrice: number | null }>;
  reply: string;
}

// ── New products from a list ────────────────────────────────────────────────

export const productIdeaSchema = z
  .object({
    text: z.string().trim().max(60_000).optional(),
    /** A PDF, photo or CSV, base64, at most 10 MB. */
    file: z.object({ name: z.string().max(255), mime: z.string().max(100), data: z.string().min(1).max(14_000_000) }).optional(),
    supplierName: z.string().trim().max(255).optional(),
    locale: z.string().max(10).optional(),
  })
  .refine((input) => Boolean(input.text) || input.file !== undefined, { message: 'Paste the list or add a file' });
export type ProductIdeaInput = z.infer<typeof productIdeaSchema>;

/** Where a field came from: the list, a fixed rule, like the shop's other products, or the model's own words. */
export type FieldSource = 'list' | 'rule' | 'like_others' | 'written' | 'guess';

/** A draft product with where each field came from. It is a real product with status `draft`. */
export interface NewProduct {
  id: string;
  name: string;
  sku: string | null;
  barcode: string | null;
  description: string | null;
  price: number | null;
  costPrice: number | null;
  currency: string;
  /** Percent of the price without VAT that is left after the cost price. */
  margin: number | null;
  /** The margin of the products it was priced like. */
  usualMargin: number | null;
  categoryId: string | null;
  categoryName: string | null;
  vatCategory: string | null;
  hsCode: string | null;
  imageUrl: string | null;
  sources: Partial<Record<'name' | 'sku' | 'barcode' | 'description' | 'price' | 'costPrice' | 'category' | 'vatCategory' | 'hsCode', FieldSource>>;
  /** Fields to look at before it goes live. */
  check: Array<'price' | 'category' | 'hsCode' | 'image' | 'description'>;
}
export interface NewProductBatch {
  id: string;
  source: string;
  at: string;
  products: NewProduct[];
  /** Lines that were already in the catalogue (by SKU or barcode), left alone. */
  known: Array<{ productId: string; name: string }>;
  /** Lines left out because an earlier line of the list has the same SKU or barcode. */
  repeated: number;
}
export const answerNewProductSchema = z.object({
  /** `publish`: into the shop; `keep`: stays a draft and leaves the batch; `drop`: deletes the draft. */
  how: z.enum(['publish', 'keep', 'drop']),
});
export type AnswerNewProductInput = z.infer<typeof answerNewProductSchema>;
export const rewriteProductSchema = z.object({
  /** What to change, like "shorter text" or "make it 22.50". */
  text: z.string().trim().min(1).max(500),
  locale: z.string().max(10).optional(),
});
export type RewriteProductInput = z.infer<typeof rewriteProductSchema>;

// ── Products ────────────────────────────────────────────────────────────────

/** What would help a product, the most useful first. `on_its_way`, `order_it` belong to WeldStash; `none`: it does well. */
export type ProductHelp = 'no_text' | 'short_text' | 'no_photo' | 'no_price' | 'no_cost' | 'low_margin' | 'offer' | 'ready_draft' | 'not_in_channel' | 'on_its_way' | 'order_it' | 'none';

export interface ProductRow {
  item: ShopItem;
  categoryName: string | null;
  status: 'draft' | 'active' | 'archived';
  price: number | null;
  currency: string;
  /** Percent of the price without VAT you keep. */
  margin: number | null;
  /** Free stock; `null` when it isn't tracked. */
  free: number | null;
  sold30: number;
  channels: string[];
  help: ProductHelp;
}
export interface ListProductsHelpQuery {
  view?: 'all' | 'better' | 'draft';
  search?: string;
  cursor?: string;
  limit?: number;
}
export interface ProductHelpSummary {
  all: number;
  better: number;
  draft: number;
  /** How many products each kind of help is for. */
  help: Partial<Record<ProductHelp, number>>;
}
/** Text for one product in the shop's own tone, to read before it is saved (AI). */
export const writeTextSchema = z.object({ productId: z.string().min(1).max(30), wish: z.string().trim().max(500).optional(), locale: z.string().max(10).optional() });
export type WriteTextInput = z.infer<typeof writeTextSchema>;
export interface WrittenText {
  description: string;
  shortDescription: string;
}

// ── Offers ──────────────────────────────────────────────────────────────────

export interface OfferIdeaRow {
  id: string;
  item: ShopItem;
  reason: 'expires' | 'stands_still' | 'too_much';
  units: number;
  /** Units left over on `until` at today's pace. */
  leftOver: number;
  until: string;
}
export interface OfferOption {
  code: 'nothing' | 'discount';
  percent: number;
  sold: number;
  leftOver: number;
  unitPrice: number;
  /** What it earns: sales without VAT, minus the cost of every unit in stock (when the cost is known). `null` when the VAT rate is not. */
  earned: number | null;
  best: boolean;
}
export interface OfferIdea extends OfferIdeaRow {
  currency: string;
  price: number;
  cost: number | null;
  perDay: number;
  /** What was counted with: units a day needed, and how an earlier discount on it did. */
  neededPerDay: number;
  earlier: { percent: number; times: number; name: string } | null;
  options: OfferOption[];
}
export const startOfferSchema = z.object({ percent: z.number().int().min(1).max(90), until: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), code: z.string().trim().max(50).optional() });
export type StartOfferInput = z.infer<typeof startOfferSchema>;

// ── The online store in words ───────────────────────────────────────────────

export const storeIdeaSchema = z.object({
  text: z.string().trim().min(1).max(1000),
  /** The page or template on screen, as the document names it (`home`). */
  template: z.string().max(60).optional(),
  locale: z.string().max(10).optional(),
});
export type StoreIdeaInput = z.infer<typeof storeIdeaSchema>;

export interface StoreChange {
  number: number;
  /** Short, in the person's language. */
  title: string;
  detail: string;
  /** The section it is in, for the marker in the preview; `null`: the theme. */
  sectionId: string | null;
  template: string | null;
}
/**
 * Numbered changes to the draft. `documents[n]` would be the draft with only
 * some of them: apply `patches` of the changes that are kept, in order, to
 * the draft and save it with `PUT /online-store/sites/:id/draft`. Nothing is
 * stored and nothing goes live by this.
 */
export interface StoreIdea {
  reply: string;
  revision: number;
  changes: Array<StoreChange & { patches: StorePatch[] }>;
}
/** RFC 6902 operations on the site document. */
export interface StorePatch {
  op: 'add' | 'remove' | 'replace' | 'move';
  path: string;
  from?: string;
  value?: unknown;
}

// ── Answers about the shop ──────────────────────────────────────────────────

export const COMMERCE_ANALYSES = ['last_week', 'per_channel', 'repeat_customers', 'sells_together', 'margins'] as const;
export type CommerceAnalysis = (typeof COMMERCE_ANALYSES)[number];
/**
 * What came out, per analysis:
 * - `last_week`: `lower` | `higher` | `same` (difference, currency)
 * - `per_channel`: `channel` (channel, share), `no_sales`
 * - `repeat_customers`: `repeat` (count, share), `no_sales`
 * - `sells_together`: `together` (first, second, times), `nothing_together`
 * - `margins`: `margin` (percent, product, lowest), `no_costs`
 *
 * `rows[].values`, in this order: `last_week` orders, sales; `per_channel`
 * orders, sales, share %; `repeat_customers` orders, sales; `sells_together`
 * times; `margins` price, cost, keep %.
 * `params.difference` is money in `params.currency`, never negative: the
 * finding says which way. `figures` codes: `sales`, `sales_before`, `orders`,
 * `orders_before` (`last_week`), `sales` (`per_channel`), `customers`, `sales`
 * (`repeat_customers`), `margin`, `products` (`margins`).
 */
export type CommerceFinding =
  | 'lower' | 'higher' | 'same' | 'channel' | 'repeat' | 'together' | 'nothing_together' | 'margin' | 'no_costs' | 'no_sales';
export type CommerceAnswer = AssistantAnswer<CommerceAnalysis, CommerceFinding>;

// ── Done for you ────────────────────────────────────────────────────────────

/**
 * - `sent_payment_link` (orderNumber, customer) because `payment_failed`
 * - `approved_order` (orderNumber, company, total, limit) because `good_customer`
 * - `started_offer` (product, percent, until), `raised_limit` (company, from, to): a person's answer, kept so it can be taken back; because `you_said`
 */
export type CommerceDoneWhat = 'sent_payment_link' | 'approved_order' | 'started_offer' | 'raised_limit';
export type CommerceDoneWhy = 'payment_failed' | 'good_customer' | 'you_said';
export type CommerceDone = AssistantDone<CommerceDoneWhat, CommerceDoneWhy>;
