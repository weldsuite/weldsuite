/**
 * How `Intl` (Node's ICU) writes the dates, times and zones of system emails
 * (`packages/core/emails/src/format.ts`), as data the Rust backend fills in
 * (`rust/crates/emails`, `when.rs` and `date.rs`):
 *
 * - {@link emailFormatData}: `email-format.*` of a language without a
 *   hand-kept `server-email-format.ts`.
 * - {@link zoneTable}: the short zone names (`timeZoneName: 'short'`) that are
 *   not the language's `GMT+2` form, one column per distinct set of names
 *   (`rust/catalogs/i18n/zone-names.json`).
 * - {@link checkEmailFormat}: does what Rust does with that data and compares
 *   it with `Intl`, over a year of times in zones around the world.
 *
 * Used by `pnpm rust:i18n` (`scripts/rust-i18n.ts`).
 */

type Strings = Record<string, string>;

/** 5 March 2026, a Thursday: a one-digit day shows whether a language pads it. */
const SAMPLE_DAY = Date.UTC(2026, 2, 5);
const AM = new Date(SAMPLE_DAY + (9 * 60 + 5) * 60_000);
const PM = new Date(SAMPLE_DAY + (15 * 60 + 5) * 60_000);

const DATE_OPTIONS = { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' } as const;
const TIME_OPTIONS = { hour: 'numeric', minute: '2-digit' } as const;

const formatters = new Map<string, Intl.DateTimeFormat>();

function formatter(intl: string, options: Intl.DateTimeFormatOptions, timeZone: string): Intl.DateTimeFormat {
  const key = `${intl}|${timeZone}|${JSON.stringify(options)}`;
  let found = formatters.get(key);
  if (!found) {
    found = new Intl.DateTimeFormat(intl, { ...options, timeZone });
    formatters.set(key, found);
  }
  return found;
}

/**
 * `formatToParts`, with the narrow no-break space (U+202F) as a space: V8's
 * `format`, which the emails use, writes a space there.
 */
function parts(intl: string, options: Intl.DateTimeFormatOptions, at: Date, timeZone = 'UTC'): Intl.DateTimeFormatPart[] {
  return formatter(intl, options, timeZone)
    .formatToParts(at)
    .map((part) => ({ ...part, value: part.value.replaceAll('\u202f', ' ') }));
}

function format(intl: string, options: Intl.DateTimeFormatOptions, at: Date, timeZone: string): string {
  return formatter(intl, options, timeZone).format(at);
}

/** `{name}` placeholders filled, as `weldsuite_i18n::fill` does. */
function fill(pattern: string, values: Strings): string {
  return pattern.replace(/\{(\w+)\}/g, (whole, name: string) => values[name] ?? whole);
}

// ── Zones ───────────────────────────────────────────────────────────────────

/** A zone at one of its UTC offsets, and an instant it has that offset. */
export interface ZoneRow {
  zone: string;
  minutes: number;
  at: Date;
}

/** The UTC offset of `zone` at `at`, in minutes. */
function offsetMinutes(zone: string, at: Date): number {
  const name = parts('en-US', { timeZoneName: 'longOffset' }, at, zone).find((p) => p.type === 'timeZoneName')?.value ?? '';
  const match = /GMT([+-])(\d\d):(\d\d)/.exec(name);
  if (!match) return 0;
  return (match[1] === '-' ? -1 : 1) * (Number(match[2]) * 60 + Number(match[3]));
}

let rows: ZoneRow[] | undefined;

/**
 * Zones `Intl.supportedValuesOf` leaves out but a recipient's zone can be: UTC
 * is what the emails fall back to (`zoneOr`).
 */
const EXTRA_ZONES = ['UTC', 'Etc/UTC', 'GMT', 'Etc/GMT'];

/** Every zone `Intl` knows, once per UTC offset it has in 2026 (sampled mid-month). */
export function zoneRows(): ZoneRow[] {
  if (rows) return rows;
  const seen = new Map<string, ZoneRow>();
  for (const zone of new Set([...Intl.supportedValuesOf('timeZone'), ...EXTRA_ZONES])) {
    for (let month = 0; month < 12; month += 1) {
      const at = new Date(Date.UTC(2026, month, 15, 12));
      const minutes = offsetMinutes(zone, at);
      const key = `${zone}|${minutes}`;
      if (!seen.has(key)) seen.set(key, { zone, minutes, at });
    }
  }
  rows = [...seen.values()].sort((a, b) => {
    if (a.zone !== b.zone) return a.zone < b.zone ? -1 : 1;
    return a.minutes - b.minutes;
  });
  return rows;
}

function zoneName(intl: string, zone: string, at: Date): string {
  return parts(intl, { timeZoneName: 'short' }, at, zone).find((p) => p.type === 'timeZoneName')?.value ?? '';
}

/** How a language writes an offset that has no name: `GMT+2`, `UTC−3`, `GMT+5:30`, and `GMT` at zero. */
export interface OffsetForm {
  prefix: string;
  plus: string;
  minus: string;
  separator: string;
  zero: string;
}

/** `name` up to the hour digits `hours`, which it ends with (perhaps followed by minutes). */
function beforeHours(name: string, hours: string, where: string): string {
  const at = name.lastIndexOf(hours);
  if (at <= 0) throw new Error(`${where}: "${name}" has no hours ${hours}`);
  return name.slice(0, at);
}

export function offsetForm(intl: string): OffsetForm {
  const january = new Date(Date.UTC(2026, 0, 15, 12));
  // Etc/GMT-4 is UTC+4 and Etc/GMT+3 is UTC−3 (POSIX signs): zones no language names.
  const plus = beforeHours(zoneName(intl, 'Etc/GMT-4', january), '4', `${intl} UTC+4`);
  const minus = beforeHours(zoneName(intl, 'Etc/GMT+3', january), '3', `${intl} UTC-3`);
  let common = 0;
  while (common < plus.length && plus[common] === minus[common]) common += 1;
  const half = zoneName(intl, 'Asia/Kolkata', january);
  const separator = /5(\D+)30$/.exec(half)?.[1] ?? ':';
  return {
    prefix: plus.slice(0, common),
    plus: plus.slice(common),
    minus: minus.slice(common),
    separator,
    // A zone at UTC+0 whose name is the offset form in most languages.
    zero: zoneName(intl, 'Africa/Abidjan', january),
  };
}

/** An offset in a language's form (`zone_name` in `when.rs`). */
export function offsetText(form: OffsetForm, minutes: number): string {
  if (minutes === 0) return form.zero;
  const hours = Math.floor(Math.abs(minutes) / 60);
  const rest = Math.abs(minutes) % 60;
  const sign = minutes < 0 ? form.minus : form.plus;
  const restText = rest === 0 ? '' : form.separator + String(rest).padStart(2, '0');
  return `${form.prefix}${sign}${hours}${restText}`;
}

/** The zone names table: a column per distinct set of names, and the rows that have a name in any. */
export interface ZoneTable {
  /** Each language's Intl tag to its column; a language with no names has none. */
  columns: Record<string, number>;
  /** `[zone, UTC offset in minutes, the name in each column ("" for the offset form)]`. */
  names: Array<[string, number, string[]]>;
}

/** The zone names of the Intl tags `intls`, in that order (the first one's column is 0). */
export function zoneTable(intls: readonly string[]): ZoneTable {
  const all = zoneRows();
  const distinct: string[][] = [];
  const keys = new Map<string, number>();
  const columns: Record<string, number> = {};
  for (const intl of new Set(intls)) {
    const form = offsetForm(intl);
    const column = all.map((row) => {
      const name = zoneName(intl, row.zone, row.at);
      return name === offsetText(form, row.minutes) ? '' : name;
    });
    if (column.every((name) => name === '')) continue;
    const key = JSON.stringify(column);
    let index = keys.get(key);
    if (index === undefined) {
      index = distinct.length;
      distinct.push(column);
      keys.set(key, index);
    }
    columns[intl] = index;
  }
  const names: ZoneTable['names'] = [];
  all.forEach((row, i) => {
    const named = distinct.map((column) => column[i]!);
    if (named.some((name) => name !== '')) names.push([row.zone, row.minutes, named]);
  });
  return { columns, names };
}

// ── Patterns ────────────────────────────────────────────────────────────────

/** `{weekday}, {month} {d}, {y}`: the long date as `formatDate` writes it. */
function dateLong(intl: string): string {
  return parts(intl, DATE_OPTIONS, new Date(SAMPLE_DAY))
    .map((part) => {
      switch (part.type) {
        case 'weekday':
          return '{weekday}';
        case 'month':
          if (/^\d+$/.test(part.value)) throw new Error(`${intl}: the long date writes the month as a number`);
          return '{month}';
        case 'day':
          return part.value.length > 1 ? '{dd}' : '{d}';
        case 'year':
          return '{y}';
        default:
          return part.value;
      }
    })
    .join('');
}

/**
 * `{h12}:{mm} {period}` / `{h}:{mm}`: the time as `formatTime` writes it,
 * `zoned` with `timeZoneName: 'short'` (`{zone}`), which can pad the hour or
 * put the zone first. And the day periods.
 */
function timePatterns(intl: string): { pattern: string; zoned: string; am: string; pm: string } {
  const period = (at: Date) => parts(intl, TIME_OPTIONS, at).find((part) => part.type === 'dayPeriod')?.value ?? '';
  const am = period(AM);
  const pm = period(PM);
  const twelve = am !== '';
  if (twelve !== (pm !== '')) throw new Error(`${intl}: the morning has a day period and the afternoon not, or the other way round`);
  // 09:05 shows whether the hour is padded.
  const of = (options: Intl.DateTimeFormatOptions) =>
    parts(intl, options, AM, 'UTC')
      .map((part) => {
        switch (part.type) {
          case 'hour':
            if (part.value.length > 1 && twelve) throw new Error(`${intl}: a padded twelve-hour clock has no placeholder`);
            if (part.value.length > 1) return '{hh}';
            return twelve ? '{h12}' : '{h}';
          case 'minute':
            return '{mm}';
          case 'dayPeriod':
            return '{period}';
          case 'timeZoneName':
            return '{zone}';
          default:
            return part.value;
        }
      })
      .join('');
  return { pattern: of(TIME_OPTIONS), zoned: of({ ...TIME_OPTIONS, timeZoneName: 'short' }), am, pm };
}

/** The weekdays as the long date writes them, Monday first (`format.weekday.long` is the name on its own). */
function dateWeekdays(intl: string): string[] {
  // 5 January 2026 is a Monday.
  return Array.from(
    { length: 7 },
    (_, i) => parts(intl, DATE_OPTIONS, new Date(Date.UTC(2026, 0, 5 + i))).find((part) => part.type === 'weekday')?.value ?? '',
  );
}

/** `{date} at {time}`: how `formatDateTime` joins the two. */
function whenPattern(intl: string): string {
  const both = format(intl, { ...DATE_OPTIONS, ...TIME_OPTIONS }, PM, 'UTC');
  const date = format(intl, DATE_OPTIONS, PM, 'UTC');
  const time = format(intl, TIME_OPTIONS, PM, 'UTC');
  const at = both.indexOf(date);
  const from = both.lastIndexOf(time);
  if (at === -1 || from === -1 || from < at + date.length) {
    throw new Error(`${intl}: "${both}" is not "${date}" and "${time}" joined`);
  }
  return `${both.slice(0, at)}{date}${both.slice(at + date.length, from)}{time}${both.slice(from + time.length)}`;
}

/**
 * `email-format.*` of a language, from `Intl` (`intl`, its tag): what a
 * hand-kept `server-email-format.ts` holds. `table` gives its zone column.
 */
export function emailFormatData(intl: string, table: ZoneTable): Strings {
  const time = timePatterns(intl);
  const form = offsetForm(intl);
  const weekdays = Object.fromEntries(dateWeekdays(intl).map((name, i) => [`email-format.date.weekday.${i}`, name]));
  return {
    'email-format.date.long': dateLong(intl),
    ...weekdays,
    'email-format.time.pattern': time.pattern,
    'email-format.time.zoned': time.zoned,
    'email-format.time.am': time.am,
    'email-format.time.pm': time.pm,
    'email-format.when.pattern': whenPattern(intl),
    'email-format.zone.column': intl in table.columns ? intl : 'none',
    'email-format.zone.prefix': form.prefix,
    'email-format.zone.plus': form.plus,
    'email-format.zone.minus': form.minus,
    'email-format.zone.separator': form.separator,
    'email-format.zone.zero': form.zero,
  };
}

// ── The check ───────────────────────────────────────────────────────────────

/** Zones the check writes times in: half-hour offsets, both hemispheres' summers, zero. */
const CHECK_ZONES = [
  'Europe/Amsterdam',
  'Europe/London',
  'Europe/Helsinki',
  'America/New_York',
  'America/Sao_Paulo',
  'Asia/Kolkata',
  'Asia/Tokyo',
  'Australia/Sydney',
  'Pacific/Chatham',
  'UTC',
];

/** Times over 2026: every month and weekday, around midnight and noon. */
const CHECK_TIMES = Array.from({ length: 12 }, (_, month) =>
  [0, 9, 11, 12, 13, 23].map((hour, i) => new Date(Date.UTC(2026, month, 1 + ((month * 5 + i) % 28), hour, (month * 7) % 60))),
).flat();

/** The calendar fields of `at` in `zone`. */
function civil(at: Date, zone: string): { y: number; m: number; d: number; weekday: number; hour: number; minute: number } {
  const get = (type: string) =>
    parts('en-US', { year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', hourCycle: 'h23', weekday: 'short' }, at, zone).find(
      (p) => p.type === type,
    )?.value ?? '';
  const weekdays = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
  return {
    y: Number(get('year')),
    m: Number(get('month')),
    d: Number(get('day')),
    weekday: weekdays.indexOf(get('weekday')),
    hour: Number(get('hour')),
    minute: Number(get('minute')),
  };
}

/**
 * Problems with a language's data (`strings`, its whole `strings.<locale>.json`
 * with English under it, as Rust reads it): each format Rust writes differently
 * from `Intl` (`intl`), with the first time it differs.
 */
export function checkEmailFormat(locale: string, intl: string, strings: Strings, table: ZoneTable): string[] {
  const text = (key: string) => strings[key] ?? '';
  const column = table.columns[text('email-format.zone.column')];
  const named = new Map(table.names.map(([zone, minutes, names]) => [`${zone.toLowerCase()}|${minutes}`, names]));
  const form: OffsetForm = {
    prefix: text('email-format.zone.prefix'),
    plus: text('email-format.zone.plus'),
    minus: text('email-format.zone.minus'),
    separator: text('email-format.zone.separator'),
    zero: text('email-format.zone.zero'),
  };
  const rust = {
    date(at: Date, zone: string) {
      const c = civil(at, zone);
      return fill(text('email-format.date.long'), {
        weekday: text(`email-format.date.weekday.${c.weekday}`),
        month: text(`format.month.long.${c.m}`),
        d: String(c.d),
        dd: String(c.d).padStart(2, '0'),
        y: String(c.y),
      });
    },
    time(at: Date, zone: string, withZone: boolean) {
      const c = civil(at, zone);
      const minutes = offsetMinutes(zone, at);
      const name = column === undefined ? '' : (named.get(`${zone.toLowerCase()}|${minutes}`)?.[column] ?? '');
      return fill(text(withZone ? 'email-format.time.zoned' : 'email-format.time.pattern'), {
        h12: String(c.hour % 12 === 0 ? 12 : c.hour % 12),
        h: String(c.hour),
        hh: String(c.hour).padStart(2, '0'),
        mm: String(c.minute).padStart(2, '0'),
        period: text(c.hour < 12 ? 'email-format.time.am' : 'email-format.time.pm'),
        zone: name || offsetText(form, minutes),
      });
    },
    when(at: Date, zone: string, withZone: boolean) {
      return fill(text('email-format.when.pattern'), { date: rust.date(at, zone), time: rust.time(at, zone, withZone) });
    },
  };
  const problems = new Map<string, string>();
  const compare = (what: string, expected: string, actual: string, at: Date, zone: string) => {
    if (expected !== actual && !problems.has(what)) {
      problems.set(what, `${locale}: ${what} at ${at.toISOString()} in ${zone}: Intl writes "${expected}", the data "${actual}"`);
    }
  };
  for (const zone of CHECK_ZONES) {
    for (const at of CHECK_TIMES) {
      compare('the date', format(intl, DATE_OPTIONS, at, zone), rust.date(at, zone), at, zone);
      compare('the time', format(intl, TIME_OPTIONS, at, zone), rust.time(at, zone, false), at, zone);
      compare('the time with its zone', format(intl, { ...TIME_OPTIONS, timeZoneName: 'short' }, at, zone), rust.time(at, zone, true), at, zone);
      compare('the date and time', format(intl, { ...DATE_OPTIONS, ...TIME_OPTIONS }, at, zone), rust.when(at, zone, false), at, zone);
      compare(
        'the date and time with its zone',
        format(intl, { ...DATE_OPTIONS, ...TIME_OPTIONS, timeZoneName: 'short' }, at, zone),
        rust.when(at, zone, true),
        at,
        zone,
      );
    }
  }
  return [...problems.values()];
}
