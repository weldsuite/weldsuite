import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { stableLanguages } from '@weldsuite/i18n/locales';
import type { UnbilledCustomer, UnbilledEntry } from '@/lib/api/domains/weldbooks-time-billing';
import {
  dateRange,
  decimalSeparator,
  entriesOf,
  groupTimeLines,
  hasUnratedEntries,
  hoursText,
  lineLocale,
  monthNames,
  previewTotals,
  type TimedEntry,
} from './time-billing';

const SERVER_CATALOGS = join(__dirname, '..', '..', '..', '..', '..', 'rust', 'catalogs', 'i18n');

/** The server's strings of a language (`pnpm rust:i18n`); English where a key is missing. */
function serverStrings(locale: string): Record<string, string> {
  const read = (l: string) =>
    JSON.parse(readFileSync(join(SERVER_CATALOGS, `strings.${l}.json`), 'utf8')) as Record<string, string>;
  return { ...read('en'), ...read(locale) };
}

/**
 * The same four entries as the server's own `group_lines` tests in
 * `rust/modules/books-sales/src/time_billing.rs`: the preview must read like the invoice will.
 */
function entry(id: string, projectId: string, user: string, date: string, hours: string, rate: string, extra: Partial<UnbilledEntry> = {}): TimedEntry {
  return {
    id,
    date,
    userId: user,
    userName: user.toUpperCase(),
    taskId: `tsk_${user}`,
    taskTitle: `Task of ${user}`,
    description: `Work ${id}`,
    activity: id === 'd' ? 'Build' : 'Design',
    hours,
    rate,
    amount: String(Number(hours) * Number(rate)),
    rateSource: 'project',
    projectId,
    projectName: `Project ${projectId}`,
    ...extra,
  };
}

const sample = (): TimedEntry[] => [
  entry('a', 'x', 'ann', '2026-11-24', '4', '100.00'),
  entry('b', 'x', 'bob', '2026-11-25', '4.5', '100.00'),
  entry('c', 'x', 'ann', '2026-11-26', '4', '100.00'),
  entry('d', 'y', 'ann', '2026-11-26', '1', '50.00'),
];

describe('the invoice lines preview, as the server groups them', () => {
  it('makes a line per task, and one for the hours without a task', () => {
    const entries = sample();
    entries[2] = { ...entries[2]!, taskId: null, taskTitle: null };
    expect(groupTimeLines(entries, 'task', 'en').map((line) => line.description)).toEqual([
      'Project x · Task of ann · 24 Nov · 4 h',
      'Project x · Task of bob · 25 Nov · 4.5 h',
      'Project x · 26 Nov · 4 h',
      'Project y · Task of ann · 26 Nov · 1 h',
    ]);
  });

  it('makes a line per project: hours times the rate, the dates as a short range', () => {
    const lines = groupTimeLines(sample(), 'project', 'en');
    expect(lines).toHaveLength(2);
    expect(lines[0]).toMatchObject({
      description: 'Project x · 24–26 Nov · 12.5 h',
      quantity: 12.5,
      unitPrice: 100,
      amount: 1250,
      projectId: 'x',
      entryIds: ['a', 'b', 'c'],
    });
    expect(lines[1]).toMatchObject({ description: 'Project y · 26 Nov · 1 h', projectId: 'y', amount: 50 });
  });

  it('groups per person, per activity and per entry', () => {
    const byPerson = groupTimeLines(sample(), 'person', 'en');
    expect(byPerson).toHaveLength(3);
    expect(byPerson[0]!.description).toBe('Project x · ANN · 24–26 Nov · 8 h');
    expect(byPerson[0]!.entryIds).toEqual(['a', 'c']);

    const byActivity = groupTimeLines(sample(), 'activity', 'en');
    expect(byActivity).toHaveLength(2);
    expect(byActivity[0]!.description).toBe('Project x · Design · 24–26 Nov · 12.5 h');

    const byEntry = groupTimeLines(sample(), 'entry', 'nl');
    expect(byEntry).toHaveLength(4);
    expect(byEntry[1]!.description).toBe('Project x · 25 nov · Work b · 4,5 u');
    expect(byEntry[1]!.quantity).toBe(4.5);
  });

  it('makes another rate another line, because a line has one unit price', () => {
    const entries = sample();
    entries[1] = { ...entries[1]!, rate: '120.00' };
    const lines = groupTimeLines(entries, 'project', 'en');
    expect(lines).toHaveLength(3);
    expect(lines.some((line) => line.unitPrice === 120 && line.entryIds.join() === 'b')).toBe(true);
  });

  it('keeps a project together, oldest group first inside it, and projects in name order', () => {
    const lines = groupTimeLines(sample(), 'person', 'en');
    expect(lines.map((line) => `${line.projectId}:${line.entryIds.join('')}`)).toEqual(['x:ac', 'x:b', 'y:d']);
  });

  it('reads an entry without a description from its activity, then from who did it', () => {
    const noText = entry('z', 'x', 'eve', '2026-11-24', '2', '10.00', { description: null, activity: null });
    expect(groupTimeLines([noText], 'entry', 'en')[0]!.description).toBe('Project x · 24 Nov · EVE · 2 h');
    const withActivity = { ...noText, activity: 'Review' };
    expect(groupTimeLines([withActivity], 'entry', 'en')[0]!.description).toBe('Project x · 24 Nov · Review · 2 h');
  });

  it('adds the lines up to the hours and the amount before VAT', () => {
    const lines = groupTimeLines(sample(), 'project', 'en');
    expect(previewTotals(lines)).toEqual({ hours: 13.5, amount: 1300 });
    expect(previewTotals([])).toEqual({ hours: 0, amount: 0 });
  });
});

describe('date ranges', () => {
  it('reads short, across months and years too', () => {
    expect(dateRange('2026-11-24', '2026-11-24', 'en')).toBe('24 Nov');
    expect(dateRange('2026-11-24', '2026-11-26', 'en')).toBe('24–26 Nov');
    expect(dateRange('2026-11-28', '2026-12-02', 'nl')).toBe('28 nov – 2 dec');
    expect(dateRange('2025-12-28', '2026-01-02', 'en')).toBe('28 Dec 2025 – 2 Jan 2026');
    expect(dateRange('2026-01-28', '2026-02-02', 'es')).toBe('28 ene – 2 feb');
    expect(dateRange('2026-07-28', '2026-08-02', 'fr')).toBe('28 juil. – 2 août');
  });

  it('reads in the memory languages too', () => {
    expect(dateRange('2026-11-24', '2026-11-26', 'de')).toBe('24–26 Nov.');
    expect(dateRange('2026-02-28', '2026-03-02', 'pl')).toBe('28 lut – 2 mar');
    expect(dateRange('2026-01-05', '2026-01-05', 'la')).toBe('5 Ian');
  });

  it.each(stableLanguages)('names the months as the server does in %s', (locale) => {
    const server = serverStrings(locale);
    expect(monthNames(locale)).toEqual(Array.from({ length: 12 }, (_, i) => server[`format.month.short.${i + 1}`]));
    expect(decimalSeparator(locale)).toBe(server['format.number.decimal']);
  });
});

describe('small helpers', () => {
  it('writes hours with two decimals at most, with the language’s decimal separator', () => {
    expect(hoursText(12.5, 'en')).toBe('12.5');
    expect(hoursText(1, 'en')).toBe('1');
    expect(hoursText(0.1167, 'nl')).toBe('0,12');
    expect(hoursText(12.5, 'es')).toBe('12,5');
    expect(hoursText(12.5, 'fr')).toBe('12,5');
    expect(hoursText(12.5, 'de')).toBe('12,5');
    expect(hoursText(12.5, 'ga')).toBe('12.5');
  });

  it('flattens a customer row into entries that know their project', () => {
    const customer: UnbilledCustomer = {
      customer: { contactId: 'prt_1', name: 'Acme' },
      hours: '5',
      amount: '500.00',
      costAmount: '0',
      currency: 'EUR',
      projects: [
        { projectId: 'p1', name: 'One', hours: '2', amount: '200.00', costAmount: '0', costs: [], entries: [entry('e1', 'p1', 'ann', '2026-11-01', '2', '100.00')] },
        { projectId: 'p2', name: 'Two', hours: '3', amount: '300.00', costAmount: '0', costs: [], entries: [entry('e2', 'p2', 'bob', '2026-11-02', '3', '100.00')] },
      ],
    };
    expect(entriesOf(customer).map((e) => [e.id, e.projectId, e.projectName])).toEqual([
      ['e1', 'p1', 'One'],
      ['e2', 'p2', 'Two'],
    ]);
  });

  it('finds entries that will be invoiced at zero for want of a rate', () => {
    expect(hasUnratedEntries(sample())).toBe(false);
    expect(hasUnratedEntries([...sample(), entry('n', 'x', 'ann', '2026-11-27', '1', '0.00', { rateSource: 'none' })])).toBe(true);
  });

  it('writes the lines in the entity’s language, as the server reads it, and in English without one', () => {
    expect(lineLocale('nl')).toBe('nl');
    expect(lineLocale('nl-NL')).toBe('nl');
    expect(lineLocale('es')).toBe('es');
    expect(lineLocale('fr_BE')).toBe('fr');
    expect(lineLocale('en')).toBe('en');
    expect(lineLocale('de-DE')).toBe('de');
    expect(lineLocale('pt-BR')).toBe('pt');
    expect(lineLocale('nb-NO')).toBe('no');
    expect(lineLocale('ja-JP')).toBe('en');
    expect(lineLocale('')).toBe('en');
    expect(lineLocale(null)).toBe('en');
    expect(lineLocale(undefined)).toBe('en');
  });
});
