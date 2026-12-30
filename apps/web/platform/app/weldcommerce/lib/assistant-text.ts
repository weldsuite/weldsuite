/**
 * The sentences the assistant's screens build from the server's codes: what
 * happens now with an order, what a question asks, and what was done.
 */
import type { CommerceDone, OrderNow, OrderQuestion } from '@weldsuite/app-api-client/schemas/commerce-assistant';
import type { TranslationsType } from '@/lib/i18n/types';
import { getLocale } from '@/lib/i18n';
import { plural } from '@/lib/i18n/plural';
import { amount, clock, dayMonth, number } from './assistant-format';
import { fill } from './text';

export type AssistantCopy = TranslationsType['weldcommerceAssistant'];

/** "Left with DHL on 3 May", with as much of it as is known. */
function shippedText(now: Extract<OrderNow, { code: 'shipped' }>, t: AssistantCopy['orders']['now']): string {
  if (now.carrier && now.at) return fill(t.shippedWithAt, { carrier: now.carrier, date: dayMonth(now.at) });
  if (now.carrier) return fill(t.shippedWith, { carrier: now.carrier });
  return now.at ? fill(t.shippedAt, { date: dayMonth(now.at) }) : t.shipped;
}

export function nowText(now: OrderNow, copy: AssistantCopy['orders']): string {
  const t = copy.now;
  switch (now.code) {
    case 'waits_payment':
      return now.since ? fill(t.waits_paymentSince, { date: dayMonth(now.since) }) : t.waits_payment;
    case 'payment_failed':
      return now.linkSentAt ? fill(t.payment_failedLink, { time: clock(now.linkSentAt) }) : t.payment_failed;
    case 'waits_stock':
      return now.expectedOn
        ? fill(t.waits_stockUntil, { item: now.itemName, date: dayMonth(now.expectedOn) })
        : fill(t.waits_stock, { item: now.itemName });
    case 'unknown_product':
      return fill(t.unknown_product, { item: now.itemName });
    case 'picking':
      return now.round === null ? t.picking : fill(t.pickingRound, { round: now.round });
    case 'shipped':
      return shippedText(now, t);
    case 'delivered':
      return now.at ? fill(t.deliveredAt, { date: dayMonth(now.at) }) : t.delivered;
    default:
      return t[now.code];
  }
}

/** "Waits for you: over its limit" for an order that needs a person. */
export function waitingText(now: OrderNow, copy: AssistantCopy['orders']): string {
  const reasons = copy.waits;
  let reason: string;
  switch (now.code) {
    case 'waits_stock':
      reason = fill(reasons.waits_stock, { item: now.itemName });
      break;
    case 'unknown_product':
      reason = fill(reasons.unknown_product, { item: now.itemName });
      break;
    case 'waits_approval':
    case 'waits_address':
    case 'waits_payment':
    case 'payment_failed':
      reason = reasons[now.code];
      break;
    default:
      reason = reasons.other;
  }
  return fill(copy.waitsPrefix, { reason });
}

export function customerLabel(question: OrderQuestion, fallback: string): string {
  if (question.kind === 'approval' && question.companyName) return question.companyName;
  return question.customerName?.trim() || fallback;
}

/** How far over the limit an approval order takes the company; `null` without a limit. */
export function overLimit(question: Extract<OrderQuestion, { kind: 'approval' }>): number | null {
  if (question.limit === null) return null;
  const counted = question.reason === 'company_threshold' ? question.total : question.open + question.total;
  return counted > question.limit ? counted - question.limit : null;
}

/** The new limit to offer: the next round 500 above what would be open. */
export function raisedLimit(question: Extract<OrderQuestion, { kind: 'approval' }>): number | null {
  if (question.limit === null || question.reason !== 'company_threshold') return null;
  return Math.ceil((Math.max(question.total, question.open + question.total) + 1) / 500) * 500;
}

function addressLine(question: Extract<OrderQuestion, { kind: 'address' }>): string {
  const a = question.address;
  return [a.address1, a.address2, [a.postalCode, a.city].filter(Boolean).join(' '), a.country].filter(Boolean).join(', ');
}

function approvalDetail(question: Extract<OrderQuestion, { kind: 'approval' }>, copy: AssistantCopy['question']): string {
  const currency = question.currency;
  let history: string;
  if (question.invoicesPaid === 0) history = copy.approvalNoHistory;
  else if (question.paidEarlyDays === null || Math.round(question.paidEarlyDays) === 0) {
    history = plural(question.invoicesPaid, copy.approvalPaid, getLocale());
  } else {
    const days = Math.abs(Math.round(question.paidEarlyDays));
    const forms = question.paidEarlyDays > 0 ? copy.approvalPaidEarly : copy.approvalPaidLate;
    history = fill(plural(question.invoicesPaid, forms, getLocale()), { days: plural(days, copy.days, getLocale()) });
  }
  const total = amount(question.open + question.total, currency);
  // `limit` is what they may order at once; what they may owe is another number.
  const limit = question.creditLimit;
  const open = limit === null ? fill(copy.approvalOpen, { total }) : fill(copy.approvalLimit, { limit: amount(limit, currency), total });
  return `${history} ${open}`;
}

export interface QuestionText {
  headline: string;
  detail: string;
}

export function questionText(question: OrderQuestion, copy: AssistantCopy['question']): QuestionText {
  const name = customerLabel(question, copy.someName);
  const currency = question.currency;
  switch (question.kind) {
    case 'approval': {
      const over = overLimit(question);
      return {
        headline:
          over === null
            ? fill(copy.approvalTitleNoLimit, { name, amount: amount(question.total, currency) })
            : fill(copy.approvalTitle, { name, amount: amount(over, currency) }),
        detail: approvalDetail(question, copy),
      };
    }
    case 'address':
      return {
        headline: fill(copy.addressTitle, { name }),
        detail: [fill(copy.addressSays, { address: addressLine(question) || '—' }), copy.addressProblem[question.problem]].join(' '),
      };
    case 'payment_failed':
      return {
        headline: fill(copy.paymentTitle, { name }),
        detail: [
          fill(copy.paymentDetail, { amount: amount(question.total, currency) }),
          question.linkSentAt ? fill(copy.paymentSent, { time: clock(question.linkSentAt) }) : null,
        ]
          .filter(Boolean)
          .join(' '),
      };
    case 'unknown_product':
      return {
        headline: fill(copy.unknownTitle, { item: question.itemName }),
        detail: [
          fill(copy.unknownDetail, { quantity: number(question.quantity), number: question.orderNumber }),
          question.itemSku ? fill(copy.unknownSku, { sku: question.itemSku }) : null,
        ]
          .filter(Boolean)
          .join(' '),
      };
    case 'no_stock':
      return {
        headline: fill(copy.stockTitle, { name: question.item.name, number: question.orderNumber }),
        detail: [
          fill(copy.stockDetail, { needed: number(question.needed), free: number(question.free) }),
          question.expectedOn ? fill(copy.stockExpected, { date: dayMonth(question.expectedOn) }) : null,
        ]
          .filter(Boolean)
          .join(' '),
      };
  }
}

function param(done: CommerceDone, key: string): string {
  const value = done.params[key];
  return value === null || value === undefined ? '' : String(value);
}

function moneyParam(done: CommerceDone, key: string): string {
  const value = done.params[key];
  const currency = param(done, 'currency') || 'EUR';
  return typeof value === 'number' ? amount(value, currency) : param(done, key);
}

export function doneText(done: CommerceDone, copy: AssistantCopy['done']): { what: string; why: string } {
  const until = param(done, 'until');
  return {
    what: fill(copy.what[done.what], {
      customer: param(done, 'customer'),
      orderNumber: param(done, 'orderNumber'),
      company: param(done, 'company'),
      product: param(done, 'product'),
      percent: param(done, 'percent'),
      until: until ? dayMonth(until) : '',
      from: moneyParam(done, 'from'),
      to: moneyParam(done, 'to'),
    }),
    why: copy.why[done.why],
  };
}
