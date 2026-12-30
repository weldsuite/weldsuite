/** A question as the sentences of the person's language: what it asks, why, and the short line about it. */
import type { StashQuestion } from '@weldsuite/app-api-client/schemas/stash-assistant';
import { fill } from '@/components/weldagent/visuals/fill';
import type { TranslationsType } from '@/lib/i18n/types';
import type { StashFormat } from './format';

type Copy = TranslationsType['weldstashAssistant']['questions'];

export interface QuestionText {
  title: string;
  detail: string;
}

/** What the count found, with what moved since, what it is worth and who counted. */
function countText(question: Extract<StashQuestion, { kind: 'count_difference' }>, c: Copy['countShort'], { number, day, money }: StashFormat): QuestionText {
  const missing = question.difference < 0;
  const parts = [fill(c.detail, { counted: number(question.counted), expected: number(question.expected) })];
  if (question.movedSince) {
    const moved = question.movedSince;
    parts.push(fill(c.moved, { date: day(moved.date), picked: number(moved.picked), received: number(moved.received) }));
  }
  if (question.value !== null) parts.push(fill(c.cost, { amount: money(Math.abs(question.value), question.currency) }));
  if (question.countedByName) parts.push(fill(c.by, { name: question.countedByName }));
  return {
    title: fill(missing ? c.missingTitle : c.extraTitle, { count: number(Math.abs(question.difference)), name: question.item.name }),
    detail: parts.join(' '),
  };
}

export function questionText(question: StashQuestion, copy: Copy, format: StashFormat): QuestionText {
  const { day } = format;
  switch (question.kind) {
    case 'count_difference':
      return countText(question, copy.countShort, format);
    case 'expires_first': {
      const c = copy.expiry;
      return {
        title: fill(format.plural(question.expiring, c.title), { count: format.number(question.expiring), name: question.item.name, date: day(question.expiresOn) }),
        detail:
          question.otherLocationCode && question.expiringLocationCode
            ? fill(c.detail, { other: question.otherLocationCode, oldest: question.expiringLocationCode })
            : c.detailNoBins,
      };
    }
    case 'parcel_still': {
      const c = copy.parcel;
      let detail = c.detailNever;
      if (question.lastScanAt) {
        const template = question.carrier ? c.detail : c.detailNoCarrier;
        detail = fill(template, { date: day(question.lastScanAt), carrier: question.carrier ?? '' });
      }
      return {
        title: fill(format.plural(question.daysStill, question.customerName ? c.title : c.titleNoName), { name: question.customerName ?? '', count: question.daysStill }),
        detail,
      };
    }
    case 'late_delivery': {
      const c = copy.late;
      const parts = [fill(c.detail, { date: day(question.expectedDate) })];
      if (question.runsOut.length > 0) parts.push(fill(c.runsOut, { products: question.runsOut.map((item) => item.name).join(', ') }));
      return {
        title: fill(format.plural(question.daysLate, c.title), { name: question.supplierName ?? copy.supplierNoName, count: question.daysLate, number: question.poNumber }),
        detail: parts.join(' '),
      };
    }
  }
}
