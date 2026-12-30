/**
 * Export the system email templates (`@weldsuite/emails`) to minijinja
 * templates under rust/catalogs/emails/, so the Rust backend sends the same
 * mail as the workers (P3 of the editions plan: "React Email templates
 * pre-rendered at build time, filled in with minijinja").
 *
 *   pnpm rust:emails           write the files
 *   pnpm rust:emails --check   exit 1 when a file is missing or stale (CI)
 *
 * How a React template becomes a minijinja one:
 *
 * - Every string prop is rendered as a sentinel (`⟦title⟧`) that React writes
 *   through untouched; afterwards each sentinel becomes `{{ title }}`.
 * - Every branch a template takes on its props (a message or none, a link or
 *   an attachment) is a boolean flag, and each combination of flags is its
 *   own variant: no logic is re-implemented in Rust, only the choice of
 *   variant.
 * - Dates go through `formatDate`, which a sentinel cannot: a fixed sample
 *   date is rendered and its formatted text becomes the placeholder; Rust
 *   formats the real date the same way (`weldsuite-emails`).
 * - English, Dutch, Spanish and French (the hand-kept languages) are
 *   `layouts.json` and `templates/<id>.json`, compiled when the server
 *   starts. Each other language (the English through the translation memory)
 *   is one file, `locales/<code>.json`, with its layouts and every template's
 *   variants: the server compiles it the first time it writes in it.
 * - The layout (`EmailLayout`: logo, inbox preview, footer) is exported once
 *   per locale and brand, and each variant only its content, so a variant is
 *   not stored three times. The plain text is stored per brand.
 * - A list of rows (`<Details>`, `<List>`) becomes a minijinja loop over
 *   `rows`: rendered with one row and with two, the second row is the loop's
 *   body, and a render with several rows of every kind must equal the loop's
 *   output. A row's own branches (an optional part) are row variants, which
 *   Rust names per row (`row.v`), as it names a template's variant.
 * - A template with several lists, rows whose shape follows from their
 *   figures, or a list inside a row (WeldDesk's report: KPIs, agents, a table
 *   per chart) cannot be rendered with one row and with two. It is rendered
 *   once, with one sample row per shape a row can take; each sample row is
 *   cut out and becomes a branch of a minijinja loop over the list it names
 *   (`ShapeListSpec`, `row.shape`).
 *
 * Templates are listed in SPECS; one not listed has no Rust version yet.
 */
// First: React's production build (see the module).
import './react-production';

import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createElement } from 'react';

import type { EmailBrand } from '../packages/core/emails/src/brand';
import { EmailLayout } from '../packages/core/emails/src/components/layout';
import type { EmailTemplate } from '../packages/core/emails/src/define';
import { formatDate, formatTime, formatTimeRange, formatWhen } from '../packages/core/emails/src/format';
import { EMAIL_LOCALES, HAND_KEPT_EMAIL_LOCALES, emailStrings, fill, type EmailLocale } from '../packages/core/emails/src/i18n';
import { renderEmail, renderHtml, renderTemplate } from '../packages/core/emails/src/render';
import { formatReportNumber } from '../packages/core/emails/src/templates/desk/report';
import { digestDueDate } from '../packages/core/emails/src/templates/flow/digest';
import { alertConditionText, formatAlertPeriod, formatPanelValue } from '../packages/core/emails/src/templates/panel/monitor-text';
import { templates, type TemplateId } from '../packages/core/emails/src/templates/index';
import { theme } from '../packages/core/emails/src/theme';

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const outDir = path.join(repo, 'rust', 'catalogs', 'emails');

/** The registered languages (`EMAIL_REGISTRY`): a language is added there, nowhere in this script. */
const LOCALES: readonly EmailLocale[] = EMAIL_LOCALES;
/**
 * The hand-kept languages live in `layouts.json` and `templates/<id>.json`, which Rust compiles at start.
 * Every other language (the English through the translation memory) is one file, `locales/<code>.json`
 * (its layouts and every template's variants), which Rust compiles the first time it writes in it.
 */
const HAND_KEPT: readonly EmailLocale[] = HAND_KEPT_EMAIL_LOCALES;
const MEMORY: readonly EmailLocale[] = LOCALES.filter((locale) => !HAND_KEPT.includes(locale));
/** The languages whose render cases Rust's tests check: the hand-kept ones and two from the memory. */
const CASE_LOCALES: readonly EmailLocale[] = [...HAND_KEPT, 'de', 'pl'];
const BRANDS = ['weldsuite', 'workspace', 'workspace_logo'] as const;
type BrandKey = (typeof BRANDS)[number];

/** Sentinels for values React or the brand helpers would otherwise change. */
const ACCENT = '#0a1b2c';
const LOGO = 'https://weld-logo.invalid/LOGO';
/** Each swapped for a placeholder: one left in a rendering is a missed spot. */
const BRAND_SENTINELS: readonly string[] = [ACCENT, LOGO];
const SAMPLE_DATE = '2001-02-03T12:00:00.000Z';
/** The characters React Email's `<Preview>` pads the preview text with. */
const PREVIEW_FILLER_CHARS = '\u00A0\u200C\u200B\u200D\u200E\u200F\uFEFF';

/** The `<div>` of preview padding at the start of `html`, or '' (`renderWhiteSpace`). */
function leadingFiller(html: string): string {
  if (!html.startsWith('<div>')) return '';
  const end = html.indexOf('</div>');
  if (end < 0) return '';
  const inner = html.slice('<div>'.length, end);
  return [...inner].every((c) => PREVIEW_FILLER_CHARS.includes(c)) ? html.slice(0, end + '</div>'.length) : '';
}

const S = (name: string) => `⟦${name}⟧`;
/** The digest's "And {count} more." in the exported render: a number no real render shows. */
const DIGEST_MORE = 7_654_321;

function overallOf(flags: Set<string>): 'red' | 'amber' | 'green' {
  if (flags.has('red')) return 'red';
  return flags.has('amber') ? 'amber' : 'green';
}

function brandOf(key: BrandKey): EmailBrand {
  switch (key) {
    case 'weldsuite':
      return { kind: 'weldsuite', module: 'WeldSign' };
    case 'workspace':
      return { kind: 'workspace', name: S('__brand_name'), accentColor: ACCENT };
    case 'workspace_logo':
      return { kind: 'workspace', name: S('__brand_name'), accentColor: ACCENT, logoUrl: LOGO };
  }
}

/** A list of rows in a template, exported as a loop (see the top of this file). */
interface ListSpec {
  /** The template flag under which the list has rows; without it the list is empty. */
  flag: string;
  /** The branches one row takes, in a fixed order: a row's `v` is the set ones joined by `+`. */
  flags: string[];
  /** Placeholders a row uses (`{{ row.<field> }}`; documentation for the Rust side). */
  fields: string[];
  /** One row's props for its flags, its sentinels made with `R(i, field)`. */
  row: (flags: Set<string>, i: number) => unknown;
  /** Rendered text that depends on how many rows there are (n) → its replacement (a sentinel). */
  counted?: (locale: EmailLocale, n: number) => Record<string, string>;
  /**
   * Lists inside a row (WeldPanel's digest: a block's headline figures and
   * top rows): a row variant with the `flag` renders one sample item, found
   * by its `marker`, which becomes a loop over `row.<list>` (`{% for <item>
   * in row.<list> %}`). The item's fields are plain sentinels (`⟦h.label⟧`).
   */
  inner?: InnerListSpec[];
  /**
   * The text of the element the rows follow (WeldPanel's digest: the intro
   * paragraph). The frame is then the render without rows, cut after that
   * element, so row variants that start and end with different elements
   * share it.
   */
  seamAfter?: (locale: EmailLocale) => string;
}

interface InnerListSpec {
  /** The row flag under which the row renders this list. */
  flag: string;
  /** The list in the row's values (`headline`): the loop runs over `row.<list>`. */
  list: string;
  /** The loop variable. */
  item: string;
  /** A text only the sample item renders. */
  marker: string;
}

/** A row's sentinel: row `i`'s `field`. */
const R = (i: number, field: string) => `⟦r${i}_${field}⟧`;

interface Spec {
  id: TemplateId;
  /**
   * The exported name, when one template is exported as several (one per
   * `kind`, so the kinds' flags don't multiply): `templates/<name>.json`.
   */
  name?: string;
  /** The branches, in a fixed order: a variant key is the set ones joined by `+`. */
  flags: string[];
  /** Placeholders the variants use (documentation for the Rust side). */
  fields: string[];
  /** Fields rendered with `<MultilineText>`. */
  multiline?: string[];
  /** A flag that adds a date: the placeholder its formatted text becomes. */
  dates?: Record<string, string>;
  /**
   * Text the render contains that Rust writes itself (a formatted time range,
   * a URL around a sentinel): rendered text → what replaces it, usually a
   * sentinel (`⟦when⟧`), before the sentinels become placeholders.
   */
  texts?: (locale: EmailLocale, flags: Set<string>) => Record<string, string>;
  /** A list of rows (`rows`), when the template has one. */
  list?: ListSpec;
  /**
   * The lists of a template that has several, in the order it renders them
   * (see `ShapeListSpec`). Not together with `list`.
   */
  lists?: (locale: EmailLocale, flags: Set<string>) => ShapeListSpec[];
  /** Flag combinations that cannot happen (a list's rows without the list): not exported. */
  exclude?: (flags: Set<string>) => boolean;
  /** The props for the flags; `rows` are the list's rows (empty without one). */
  props: (flags: Set<string>, rows: unknown[]) => Record<string, unknown>;
}

/**
 * One of several lists a template renders (the KPIs, agents and charts of a
 * report), where `ListSpec` does not fit: it is for one list, `rows`, whose
 * rows differ by flags. React renders one sample row per shape a row can
 * take; each row is cut out of the render with the element around it and put
 * back inside a loop, so Rust passes the rows and re-implements no markup:
 *
 *   {% for row in kpis %}{% if row.shape == "value" %}…{% elif row.shape == "green" %}…{% endif %}{% endfor %}
 */
interface ShapeListSpec {
  /** The list in the template's values (`kpis`; `chart.rows` inside a row of `charts`). */
  list: string;
  /** The loop variable. */
  item: string;
  /**
   * React leaves the section around the rows out when the list is empty, so
   * the section goes inside `{% if list %}`: the table around the rows, and in
   * the plain text the title line above them when `titled`.
   */
  section?: 'plain' | 'titled';
  /** One sample row per shape, in the order they are rendered. Rust sets `shape` on every row it passes. */
  shapes: ShapeSpec[];
}

interface ShapeSpec {
  name: string;
  /** A text only this sample row renders: how the row is found. */
  marker: string;
  /** What the row is: the innermost table around the marker (default), or its paragraph. */
  element?: 'table' | 'p';
  /** Rendered text → sentinel, inside the row. Each must occur exactly once there. */
  texts?: Record<string, string>;
  /** Lists inside the row. */
  lists?: ShapeListSpec[];
}

/** `billing.dunning`'s kind from its flags: none is a failed charge. */
function dunningKind(flags: Set<string>): 'failed' | 'reminder' | 'ended' | 'upcoming' {
  if (flags.has('upcoming')) return 'upcoming';
  if (flags.has('ended')) return 'ended';
  if (flags.has('reminder')) return 'reminder';
  return 'failed';
}

/** `billing.order`'s kind from its flags: none is a trial that started. */
function orderKind(
  flags: Set<string>,
): 'trialStarted' | 'subscribed' | 'withdrawn' | 'stopped' | 'renewal' | 'extraOrdered' | 'extraWithdrawn' {
  if (flags.has('subscribed')) return 'subscribed';
  if (flags.has('withdrawn')) return 'withdrawn';
  if (flags.has('stopped')) return 'stopped';
  if (flags.has('renewal')) return 'renewal';
  if (flags.has('extra_ordered')) return 'extraOrdered';
  if (flags.has('extra_withdrawn')) return 'extraWithdrawn';
  return 'trialStarted';
}

/** `billing.invoice`'s VAT line from its flags: none is VAT charged at a rate. */
function invoiceVat(flags: Set<string>): 'charged' | 'reverse' | 'outside' {
  if (flags.has('outside')) return 'outside';
  if (flags.has('reverse')) return 'reverse';
  return 'charged';
}

/** The buyer-invitation role a case's flags pick. */
function buyerRole(f: ReadonlySet<string>): 'admin' | 'approver' | 'buyer' {
  if (f.has('role_admin')) return 'admin';
  if (f.has('role_approver')) return 'approver';
  return 'buyer';
}

const SPECS: Spec[] = [
  {
    id: 'sign.request',
    flags: ['message', 'expires', 'reminder'],
    fields: ['sender_name', 'title', 'message', 'url', 'expires_date'],
    multiline: ['message'],
    dates: { expires: 'expires_date' },
    props: (f) => ({
      senderName: S('sender_name'),
      title: S('title'),
      message: f.has('message') ? S('message') : null,
      url: S('url'),
      expiresAt: f.has('expires') ? SAMPLE_DATE : null,
      timeZone: 'UTC',
      reminder: f.has('reminder'),
    }),
  },
  {
    id: 'sign.code',
    flags: [],
    fields: ['title', 'code', 'minutes'],
    props: () => ({ title: S('title'), code: S('code'), expiresInMinutes: S('minutes') }),
  },
  {
    // WeldForms: the code a respondent enters on a verified-email form.
    id: 'forms.code',
    flags: [],
    fields: ['title', 'code', 'minutes'],
    props: () => ({ title: S('title'), code: S('code'), expiresInMinutes: S('minutes') }),
  },
  // WeldForms: an invitation (or a reminder of one) with the person's own link.
  // A sender's own subject is used by Rust as is (`subject` is never rendered).
  {
    id: 'forms.invite',
    flags: ['message', 'closes', 'reminder'],
    fields: ['sender_name', 'title', 'message', 'url', 'closes_date'],
    multiline: ['message'],
    dates: { closes: 'closes_date' },
    props: (f) => ({
      senderName: S('sender_name'),
      title: S('title'),
      subject: null,
      message: f.has('message') ? S('message') : null,
      url: S('url'),
      closesAt: f.has('closes') ? SAMPLE_DATE : null,
      timeZone: 'UTC',
      reminder: f.has('reminder'),
    }),
  },
  // WeldForms: a copy of the respondent's answers (a <Details> row per answer).
  {
    id: 'forms.receipt',
    flags: ['rows', 'number'],
    fields: ['title', 'number'],
    list: { flag: 'rows', flags: [], fields: ['question', 'answer'], row: (_f, i) => ({ question: R(i, 'question'), answer: R(i, 'answer') }) },
    props: (f, rows) => ({ title: S('title'), number: f.has('number') ? S('number') : null, answers: rows }),
  },
  // WeldForms: a new response to a subscriber: the answers, or only the link
  // when the form has sensitive fields (`link_only`, `answers: null`).
  {
    id: 'forms.response',
    flags: ['respondent', 'link_only', 'rows'],
    fields: ['title', 'respondent', 'url'],
    exclude: (f) => f.has('link_only') && f.has('rows'),
    list: { flag: 'rows', flags: [], fields: ['question', 'answer'], row: (_f, i) => ({ question: R(i, 'question'), answer: R(i, 'answer') }) },
    props: (f, rows) => ({
      title: S('title'),
      number: null,
      respondent: f.has('respondent') ? S('respondent') : null,
      answers: f.has('link_only') ? null : rows,
      url: S('url'),
    }),
  },
  // WeldForms: the daily digest. `count` reads as its sentinel and counts as
  // DIGEST_MORE more than the rows shown (`more`: "And {count} more."
  // renders) or as the rows shown; the list's title carries how many are
  // listed (`listed`).
  {
    id: 'forms.digest',
    flags: ['rows', 'more'],
    fields: ['title', 'workspace_name', 'count', 'more', 'listed', 'url'],
    texts: () => ({ [String(DIGEST_MORE)]: S('more') }),
    list: {
      flag: 'rows',
      flags: ['respondent', 'summary', 'number'],
      fields: ['respondent', 'summary', 'number'],
      row: (f, i) => ({
        number: f.has('number') ? R(i, 'number') : null,
        respondent: f.has('respondent') ? R(i, 'respondent') : null,
        summary: f.has('summary') ? R(i, 'summary') : null,
      }),
      counted: (locale, n) => {
        const latest = emailStrings(locale).forms.digest.latest;
        return { [`${latest} · ${n}`]: `${latest} · ${S('listed')}` };
      },
    },
    props: (f, rows) => ({
      title: S('title'),
      workspaceName: S('workspace_name'),
      // Text where it is filled in, a number where `count - responses.length` is worked out.
      count: { toString: () => S('count'), valueOf: () => (f.has('more') ? DIGEST_MORE + rows.length : rows.length) },
      responses: rows,
      url: S('url'),
    }),
  },
  // WeldForms: the workspace used 80 % (`full` unset) or all of its monthly responses.
  {
    id: 'forms.quota',
    flags: ['full'],
    fields: ['workspace_name', 'percent', 'used', 'limit', 'resets_date', 'url'],
    texts: (locale) => ({ [formatDate(SAMPLE_DATE, locale, 'UTC')]: S('resets_date') }),
    props: (f) => ({
      workspaceName: S('workspace_name'),
      percent: f.has('full') ? 100 : S('percent'),
      used: S('used'),
      limit: S('limit'),
      resetsAt: SAMPLE_DATE,
      url: S('url'),
    }),
  },
  {
    id: 'sign.completed',
    flags: ['attached', 'url', 'for_sender'],
    fields: ['title', 'signers', 'url'],
    props: (f) => ({
      title: S('title'),
      signers: [S('signers')],
      attached: f.has('attached'),
      url: f.has('url') ? S('url') : null,
      forSender: f.has('for_sender'),
    }),
  },
  {
    id: 'sign.declined',
    flags: [],
    fields: ['title', 'declined_by', 'reason', 'url'],
    multiline: ['reason'],
    props: () => ({ title: S('title'), declinedBy: S('declined_by'), reason: S('reason'), url: S('url') }),
  },
  {
    id: 'sign.voided',
    flags: [],
    fields: ['sender_name', 'title', 'reason'],
    multiline: ['reason'],
    props: () => ({ senderName: S('sender_name'), title: S('title'), reason: S('reason') }),
  },
  {
    id: 'sign.expired',
    flags: ['unsigned'],
    fields: ['title', 'unsigned', 'url'],
    props: (f) => ({ title: S('title'), unsigned: f.has('unsigned') ? [S('unsigned')] : [], url: S('url') }),
  },
  // The order portal's sign-in mail (WeldCommerce): a link and a code, or a code only.
  {
    id: 'portal.sign-in',
    flags: ['url'],
    fields: ['portal_name', 'code', 'url', 'minutes'],
    props: (f) => ({
      portalName: S('portal_name'),
      code: S('code'),
      url: f.has('url') ? S('url') : null,
      expiresInMinutes: S('minutes'),
    }),
  },
  // WeldSuite's own sign-in screens (ADR SEC-016): the codes Zitadel hands
  // back instead of mailing them, and the invitation it used to send.
  {
    id: 'auth.verify-email',
    flags: [],
    fields: ['code', 'url', 'minutes'],
    props: () => ({ code: S('code'), url: S('url'), expiresInMinutes: S('minutes') }),
  },
  {
    id: 'auth.sign-in-code',
    flags: [],
    fields: ['code', 'minutes'],
    props: () => ({ code: S('code'), expiresInMinutes: S('minutes') }),
  },
  {
    id: 'auth.password-reset',
    flags: [],
    fields: ['email', 'code', 'url', 'minutes'],
    props: () => ({ email: S('email'), code: S('code'), url: S('url'), expiresInMinutes: S('minutes') }),
  },
  {
    id: 'workspace.invitation',
    flags: [],
    fields: ['inviter_name', 'workspace_name', 'role', 'accept_url', 'recipient_email'],
    props: () => ({
      inviterName: S('inviter_name'),
      workspaceName: S('workspace_name'),
      role: S('role'),
      acceptUrl: S('accept_url'),
      recipientEmail: S('recipient_email'),
    }),
  },
  {
    id: 'workspace.export',
    flags: ['failed'],
    fields: ['workspace_name', 'export_url'],
    props: (f) => ({
      workspaceName: S('workspace_name'),
      failed: f.has('failed'),
      exportUrl: S('export_url'),
    }),
  },
  // A workspace's storage (`work`: on a plan for work) at 80% (none) or 95% (`almost_full`), with what
  // takes the space (`rows`, named by Rust from `workspaceStorage.kinds`).
  {
    id: 'workspace.storage',
    flags: ['almost_full', 'work', 'rows'],
    fields: ['workspace_name', 'used', 'limit', 'url'],
    list: { flag: 'rows', flags: [], fields: ['kind', 'size'], row: (_f, i) => ({ kind: R(i, 'kind'), size: R(i, 'size') }) },
    props: (f, rows) => ({
      workspaceName: S('workspace_name'),
      almostFull: f.has('almost_full'),
      work: f.has('work'),
      used: S('used'),
      limit: S('limit'),
      kinds: rows,
      url: S('url'),
    }),
  },
  {
    id: 'workspace.guardian-consent',
    flags: [],
    fields: ['workspace_name', 'child_name', 'child_email', 'team_url'],
    props: () => ({
      workspaceName: S('workspace_name'),
      childName: S('child_name'),
      childEmail: S('child_email'),
      teamUrl: S('team_url'),
    }),
  },
  {
    id: 'workspace.unused',
    flags: ['last'],
    fields: ['workspace_name', 'date', 'url'],
    props: (f) => ({
      workspaceName: S('workspace_name'),
      date: S('date'),
      last: f.has('last'),
      url: S('url'),
    }),
  },
  {
    id: 'hr.payslip-ready',
    flags: ['name', 'url'],
    fields: ['recipient_name', 'employer_name', 'pay_date', 'url'],
    // The pay date is formatted by Rust (`formatDate(${payDate}T12:00:00Z, locale, UTC)`).
    texts: (locale) => ({ [formatDate(SAMPLE_DATE, locale, 'UTC')]: S('pay_date') }),
    props: (f) => ({
      recipientName: f.has('name') ? S('recipient_name') : null,
      employerName: S('employer_name'),
      payDate: SAMPLE_DATE.slice(0, 10),
      url: f.has('url') ? S('url') : null,
    }),
  },
  {
    id: 'hr.bank-changed',
    flags: ['name', 'by_employee'],
    fields: ['recipient_name', 'employer_name', 'when'],
    // "<date>, <time zone>" of the change, formatted by Rust in UTC (the worker passes no zone).
    texts: (locale) => ({
      [`${formatDate(SAMPLE_DATE, locale, 'UTC')}, ${formatTime(SAMPLE_DATE, locale, 'UTC', true)}`]: S('when'),
    }),
    props: (f) => ({
      recipientName: f.has('name') ? S('recipient_name') : null,
      employerName: S('employer_name'),
      byEmployee: f.has('by_employee'),
      changedAt: SAMPLE_DATE,
    }),
  },
  // AI settings: a provider outside the EU was enabled; sent to the workspace owners.
  {
    id: 'ai.provider-enabled',
    flags: ['name', 'own'],
    fields: ['recipient_name', 'workspace_name', 'provider_name', 'enabled_by', 'url'],
    props: (f) => ({
      recipientName: f.has('name') ? S('recipient_name') : null,
      workspaceName: S('workspace_name'),
      providerName: S('provider_name'),
      enabledBy: S('enabled_by'),
      keySource: f.has('own') ? 'own' : 'weldsuite',
      settingsUrl: S('url'),
    }),
  },
  // EU plan billing (ADR BILL-014): a failed charge, the reminder halfway
  // through the grace period, and the plan ending on Free. No flag: failed.
  // `upcoming`: the notice before the renewal of a plan without a payment
  // method; `nomethod`: a failed charge or its reminder for want of one.
  {
    id: 'billing.dunning',
    flags: ['reminder', 'ended', 'upcoming', 'nomethod', 'paidplan'],
    fields: ['workspace_name', 'plan_name', 'amount', 'ends_on', 'url'],
    // One kind at a time; `nomethod` only words `failed` and `reminder`,
    // `paidplan` (ADR BILL-020) only `reminder` and `upcoming`.
    exclude: (f) =>
      ['reminder', 'ended', 'upcoming'].filter((k) => f.has(k)).length > 1 ||
      (f.has('nomethod') && (f.has('ended') || f.has('upcoming'))) ||
      (f.has('paidplan') && !f.has('reminder') && !f.has('upcoming')),
    props: (f) => ({
      kind: dunningKind(f),
      workspaceName: S('workspace_name'),
      planName: S('plan_name'),
      amount: S('amount'),
      endsOn: S('ends_on'),
      url: S('url'),
      noMethod: f.has('nomethod'),
      paidPlanRequired: f.has('paidplan'),
    }),
  },
  // The credit wallet (ADR BILL-018): no flag, the wallet is empty;
  // `planused`, the plan's credits for the period are used up; `topupfailed`,
  // an automatic top-up couldn't be charged and is off; `numbersrenewal`, the
  // credits bought won't cover the phone numbers' renewal.
  {
    id: 'billing.wallet',
    flags: ['planused', 'topupfailed', 'numbersrenewal'],
    fields: ['workspace_name', 'renews_on', 'credits', 'url'],
    exclude: (f) => ['planused', 'topupfailed', 'numbersrenewal'].filter((k) => f.has(k)).length > 1,
    props: (f) => {
      let kind = 'empty';
      if (f.has('numbersrenewal')) kind = 'numbersRenewal';
      else if (f.has('topupfailed')) kind = 'autoTopUpFailed';
      else if (f.has('planused')) kind = 'planUsed';
      return {
        kind,
        workspaceName: S('workspace_name'),
        renewsOn: S('renews_on'),
        credits: S('credits'),
        url: S('url'),
      };
    },
  },
  // A usage meter at 80% (none) or 100% (`full`) of the plan's monthly
  // allowance (ADR BILL-017); `stops` when the plan stops there instead of
  // charging credits. The meter's name is filled in by Rust from
  // `billingUsage.meters`.
  {
    id: 'billing.usage',
    flags: ['full', 'stops'],
    fields: ['workspace_name', 'meter', 'used', 'allowance', 'resets_on', 'url'],
    props: (f) => ({
      full: f.has('full'),
      stops: f.has('stops'),
      workspaceName: S('workspace_name'),
      meter: S('meter'),
      used: S('used'),
      allowance: S('allowance'),
      resetsOn: S('resets_on'),
      url: S('url'),
    }),
  },
  // The invoice of a paid charge (ADR BILL-014, decision 5). The VAT line is
  // a flag per treatment: none is VAT charged at a rate (domestic or OSS),
  // `reverse` a reverse charge, `outside` a customer outside the EU.
  {
    id: 'billing.invoice',
    flags: ['reverse', 'outside'],
    fields: ['workspace_name', 'number', 'date', 'amount', 'vat_amount', 'vat_rate', 'url'],
    exclude: (f) => f.has('reverse') && f.has('outside'),
    props: (f) => ({
      workspaceName: S('workspace_name'),
      number: S('number'),
      date: S('date'),
      amount: S('amount'),
      vat: invoiceVat(f),
      vatAmount: S('vat_amount'),
      vatRate: S('vat_rate'),
      url: S('url'),
    }),
  },
  // A new workspace's card trial (ADR BILL-020). No flag: the trial ends in
  // seven days and the card is charged then (`yearly` for a yearly cycle);
  // `deletion`: the plan ended and the workspace is deleted unless a plan is
  // chosen (`trial` when it ended during its trial).
  {
    id: 'billing.trial',
    flags: ['yearly', 'deletion', 'trial'],
    fields: ['workspace_name', 'plan_name', 'seats', 'amount', 'date', 'url'],
    // `yearly` only words the reminder, `trial` only the deletion notice.
    exclude: (f) => (f.has('deletion') && f.has('yearly')) || (!f.has('deletion') && f.has('trial')),
    props: (f) => ({
      kind: f.has('deletion') ? 'deletion' : 'ending',
      workspaceName: S('workspace_name'),
      planName: S('plan_name'),
      seats: S('seats'),
      yearly: f.has('yearly'),
      amount: S('amount'),
      date: S('date'),
      url: S('url'),
      trial: f.has('trial'),
    }),
  },
  // A private person's order of a plan, one kind at a time (none: its trial
  // started); `refund`: money goes back; `terms`: the terms have a page.
  {
    id: 'billing.order',
    flags: [
      'subscribed',
      'withdrawn',
      'stopped',
      'renewal',
      'extra_ordered',
      'extra_withdrawn',
      'yearly',
      'refund',
      'terms',
    ],
    fields: [
      'workspace_name',
      'plan_name',
      'amount',
      'paid',
      'ordered_on',
      'date',
      'withdraw_until',
      'url',
      'contact',
      'terms_url',
    ],
    // `yearly` words what still runs, `refund` what ended, `terms` a new order.
    exclude: (f) => {
      const left = f.has('withdrawn') || f.has('stopped') || f.has('extra_withdrawn');
      const kinds = ['subscribed', 'withdrawn', 'stopped', 'renewal', 'extra_ordered', 'extra_withdrawn'];
      return (
        kinds.filter((k) => f.has(k)).length > 1 ||
        (f.has('yearly') && (left || f.has('extra_ordered'))) ||
        (f.has('refund') && !left) ||
        (f.has('terms') && (left || f.has('renewal')))
      );
    },
    props: (f) => ({
      kind: orderKind(f),
      workspaceName: S('workspace_name'),
      planName: S('plan_name'),
      yearly: f.has('yearly'),
      amount: S('amount'),
      paid: S('paid'),
      refund: f.has('refund'),
      orderedOn: S('ordered_on'),
      date: S('date'),
      withdrawUntil: S('withdraw_until'),
      url: S('url'),
      contact: S('contact'),
      termsUrl: f.has('terms') ? S('terms_url') : null,
    }),
  },
  // WeldFlow's published status report: the overall colour is two flags (none:
  // green, `amber`, `red`; `amber+red` is exported but never chosen, it renders
  // as red). The period label is written by Rust (`period_label`).
  {
    id: 'flow.status-report',
    flags: ['name', 'by', 'amber', 'red'],
    fields: ['recipient_name', 'project_name', 'period_label', 'summary', 'published_by', 'url'],
    multiline: ['summary'],
    props: (f) => ({
      recipientName: f.has('name') ? S('recipient_name') : null,
      projectName: S('project_name'),
      periodLabel: S('period_label'),
      overall: overallOf(f),
      summary: S('summary'),
      publishedBy: f.has('by') ? S('published_by') : null,
      url: S('url'),
    }),
  },
  // WeldFlow's invitation of a CRM contact to the client project portal.
  {
    id: 'flow.portal-invitation',
    flags: ['name', 'by'],
    fields: ['contact_name', 'project_name', 'invited_by', 'workspace_name', 'url'],
    props: (f) => ({
      contactName: f.has('name') ? S('contact_name') : null,
      projectName: S('project_name'),
      invitedBy: f.has('by') ? S('invited_by') : null,
      workspaceName: S('workspace_name'),
      url: S('url'),
    }),
  },
  // WeldCommerce (B2B): access for a buyer, the order copy, and the approval mails.
  // The role and the reason are enums, so each value is a flag (none set: 'buyer', 'buyer_limit').
  {
    id: 'commerce.buyer-invitation',
    flags: ['inviter', 'url', 'role_approver', 'role_admin'],
    fields: ['shop_name', 'company_name', 'inviter_name', 'shop_url'],
    exclude: (f) => f.has('role_approver') && f.has('role_admin'),
    props: (f) => ({
      shopName: S('shop_name'),
      companyName: S('company_name'),
      inviterName: f.has('inviter') ? S('inviter_name') : null,
      role: buyerRole(f),
      shopUrl: f.has('url') ? S('shop_url') : null,
    }),
  },
  {
    id: 'commerce.order-confirmation',
    flags: ['rows', 'url', 'approval', 'invoice'],
    fields: ['shop_name', 'order_number', 'currency', 'subtotal', 'shipping_total', 'tax_total', 'total', 'order_url'],
    list: {
      flag: 'rows',
      flags: [],
      fields: ['name', 'quantity', 'total'],
      row: (_f, i) => ({ name: R(i, 'name'), quantity: R(i, 'quantity'), total: R(i, 'total') }),
    },
    props: (f, rows) => ({
      shopName: S('shop_name'),
      orderNumber: S('order_number'),
      currency: S('currency'),
      lines: rows,
      subtotal: S('subtotal'),
      shippingTotal: S('shipping_total'),
      taxTotal: S('tax_total'),
      total: S('total'),
      orderUrl: f.has('url') ? S('order_url') : null,
      awaitingApproval: f.has('approval'),
      onInvoice: f.has('invoice'),
    }),
  },
  {
    id: 'commerce.approval-requested',
    flags: ['company', 'url', 'reason_company'],
    fields: ['shop_name', 'order_number', 'currency', 'total', 'requested_by', 'company_name', 'shop_url'],
    props: (f) => ({
      shopName: S('shop_name'),
      orderNumber: S('order_number'),
      currency: S('currency'),
      total: S('total'),
      requestedBy: S('requested_by'),
      companyName: f.has('company') ? S('company_name') : null,
      reason: f.has('reason_company') ? 'company_threshold' : 'buyer_limit',
      shopUrl: f.has('url') ? S('shop_url') : null,
    }),
  },
  {
    id: 'commerce.approval-decided',
    flags: ['approved', 'by', 'comment', 'pay'],
    fields: ['shop_name', 'order_number', 'currency', 'total', 'decided_by', 'comment', 'payment_url'],
    multiline: ['comment'],
    // A payment link is only ever shown for an approved order.
    exclude: (f) => f.has('pay') && !f.has('approved'),
    props: (f) => ({
      shopName: S('shop_name'),
      orderNumber: S('order_number'),
      currency: S('currency'),
      total: S('total'),
      approved: f.has('approved'),
      decidedBy: f.has('by') ? S('decided_by') : null,
      comment: f.has('comment') ? S('comment') : null,
      paymentUrl: f.has('pay') ? S('payment_url') : null,
    }),
  },
  {
    id: 'commerce.payment-link',
    flags: [],
    fields: ['shop_name', 'order_number', 'currency', 'total', 'payment_url'],
    props: () => ({
      shopName: S('shop_name'),
      orderNumber: S('order_number'),
      currency: S('currency'),
      total: S('total'),
      paymentUrl: S('payment_url'),
    }),
  },
  // WeldReach's access decisions, sent by `weldsuite admin access` (ADR
  // SEC-014). The three limits go through `toLocaleString`, which leaves a
  // sentinel string as it is; Rust groups the digits the same way (en-US
  // `1,000`, nl-NL `1.000`).
  {
    id: 'reach.access-approved',
    flags: ['name', 'limits'],
    fields: ['recipient_name', 'workspace_name', 'url', 'domains', 'mailboxes', 'sends'],
    props: (f) => ({
      recipientName: f.has('name') ? S('recipient_name') : null,
      workspaceName: S('workspace_name'),
      url: S('url'),
      limits: f.has('limits')
        ? { maxDomains: S('domains'), maxMailboxes: S('mailboxes'), maxDailySends: S('sends') }
        : null,
    }),
  },
  {
    id: 'reach.access-rejected',
    flags: ['name', 'url'],
    fields: ['recipient_name', 'workspace_name', 'reason', 'url'],
    multiline: ['reason'],
    props: (f) => ({
      recipientName: f.has('name') ? S('recipient_name') : null,
      workspaceName: S('workspace_name'),
      reason: S('reason'),
      url: f.has('url') ? S('url') : null,
    }),
  },
  // WeldMeet's invitation: the join link, and the meeting's time when it is
  // scheduled (`formatWhen`, written by Rust, becomes `{{ when }}`).
  {
    id: 'meet.invitation',
    flags: ['when', 'description'],
    fields: ['organizer_name', 'title', 'when', 'description', 'join_url'],
    multiline: ['description'],
    texts: (locale) => ({
      [formatWhen({ start: SAMPLE_DATE, end: '2001-02-03T13:00:00.000Z', locale, timeZone: 'UTC' })]: S('when'),
    }),
    props: (f) => ({
      organizerName: S('organizer_name'),
      title: S('title'),
      description: f.has('description') ? S('description') : null,
      startTime: f.has('when') ? SAMPLE_DATE : null,
      endTime: f.has('when') ? '2001-02-03T13:00:00.000Z' : null,
      timezone: 'UTC',
      joinUrl: S('join_url'),
    }),
  },
  panelUsageSpec(),
  deskReportSpec(),
  flowDigestSpec(),
  ...calendarSpecs(),
  ...bookingSpecs(),
  ...panelMonitorSpecs(),
];

/**
 * WeldPanel's usage notice to a workspace's owners, one kind at a time: 80%
 * of an allowance (no flag), all of it (`full`), recordings stopped
 * (`replay_blocked`) and events dropped (`events_blocked`). The four figures
 * go through `Intl.NumberFormat`, which turns a sentinel into `NaN`, so each
 * sample figure's formatted text becomes its placeholder and Rust groups the
 * digits the same way (`weldsuite_emails::panel`).
 */
function panelUsageSpec(): Spec {
  // Sample figures no other part of the email contains.
  const FIGURES = { events_used: 930001, events_allowance: 930002, recordings_used: 930003, recordings_allowance: 930004 };
  const KINDS = ['full', 'replay_blocked', 'events_blocked'] as const;
  return {
    id: 'panel.usage',
    flags: [...KINDS],
    fields: ['workspace_name', 'events_used', 'events_allowance', 'recordings_used', 'recordings_allowance', 'resets_date', 'url'],
    exclude: (f) => f.size > 1,
    texts: (locale) => {
      const number = new Intl.NumberFormat(locale);
      return {
        [formatDate(SAMPLE_DATE, locale, 'UTC')]: S('resets_date'),
        ...Object.fromEntries(Object.entries(FIGURES).map(([field, value]) => [number.format(value), S(field)])),
      };
    },
    props: (f) => ({
      workspaceName: S('workspace_name'),
      kind: KINDS.find((kind) => f.has(kind)) ?? 'near',
      events: { used: FIGURES.events_used, allowance: FIGURES.events_allowance },
      recordings: { used: FIGURES.recordings_used, allowance: FIGURES.recordings_allowance },
      resetsAt: SAMPLE_DATE,
      url: S('url'),
    }),
  };
}

/**
 * WeldFlow's daily task digest (`flow.digest`): three lists of tasks
 * (`overdue`, `today`, `week`), each in a section that is left out when it
 * is empty. The one flag, `overdue`, is whether anything is overdue: the
 * subject then counts the overdue tasks, else every task listed, and
 * without it the overdue list is not rendered at all. The counts in the
 * subject, the inbox preview and the section titles are placeholders Rust
 * fills in, as are the dates (`weldsuite_emails::flow::digest`).
 */
function flowDigestSpec(): Spec {
  // The sample due date: another day than SAMPLE_DATE (the kicker's), so neither text contains the other.
  const DIGEST_DUE_DATE = '2001-03-04T12:00:00.000Z';
  // The lists in the order the template renders them, with their counts' placeholders.
  const DIGEST_LISTS = [
    { list: 'overdue', count: 'overdue_count' },
    { list: 'today', count: 'today_count' },
    { list: 'week', count: 'week_count' },
  ] as const;
  // A task row: with its project's name, the word for a personal task, or neither (a project without a name).
  const DIGEST_SHAPES = ['project', 'personal', 'plain'] as const;
  const listed = (f: Set<string>) => DIGEST_LISTS.filter(({ list }) => list !== 'overdue' || f.has('overdue'));
  type Shape = (typeof DIGEST_SHAPES)[number];
  // A plain row has a project whose name is blank; a personal task has none.
  const projectName = (list: string, shape: Shape) => {
    if (shape === 'project') return S(`${list}_${shape}_project`);
    return shape === 'plain' ? ' ' : null;
  };
  const sample = (list: string, shape: Shape) => ({
    title: S(`${list}_${shape}_title`),
    url: S(`${list}_${shape}_url`),
    projectName: projectName(list, shape),
    personal: shape === 'personal',
    dueDate: DIGEST_DUE_DATE,
  });
  const perList = DIGEST_SHAPES.length;
  return {
    id: 'flow.digest',
    flags: ['overdue'],
    fields: [
      'first_name',
      'workspace_name',
      'date',
      'overdue_count',
      'today_count',
      'week_count',
      'total',
      'tasks_url',
      'settings_url',
    ],
    lists: (locale, f) =>
      listed(f).map(({ list }) => ({
        list,
        item: 'task',
        section: 'titled',
        shapes: DIGEST_SHAPES.map((shape) => ({
          name: shape,
          marker: S(`${list}_${shape}_title`),
          texts: {
            [S(`${list}_${shape}_title`)]: S('task.title'),
            [S(`${list}_${shape}_url`)]: S('task.url'),
            ...(shape === 'project' ? { [S(`${list}_${shape}_project`)]: S('task.project') } : {}),
            [digestDueDate(DIGEST_DUE_DATE, locale, 'UTC')]: S('task.due'),
          },
        })),
      })),
    texts: (locale, f) => {
      const t = emailStrings(locale).digest;
      const overdue = f.has('overdue');
      const label = { overdue: t.overdue, today: t.today, week: t.week };
      const out: Record<string, string> = {
        [formatDate(SAMPLE_DATE, locale, 'UTC')]: S('date'),
        [fill(t.preview, { overdue: overdue ? perList : 0, today: perList, week: perList })]: fill(t.preview, {
          overdue: S('overdue_count'),
          today: S('today_count'),
          week: S('week_count'),
        }),
        ...(overdue
          ? { [fill(t.subject.overdue, { count: perList })]: fill(t.subject.overdue, { count: S('overdue_count') }) }
          : { [fill(t.subject.upcoming, { count: perList * listed(f).length })]: fill(t.subject.upcoming, { count: S('total') }) }),
      };
      for (const { list, count } of listed(f)) {
        out[`${label[list]} · ${perList}`] = `${label[list]} · ${S(count)}`;
        out[`${escapeHtml(label[list])} · ${perList}`] = `${escapeHtml(label[list])} · ${S(count)}`;
      }
      // Replaced one after the other: a text inside another would be replaced in the wrong place.
      const keys = Object.keys(out);
      for (const key of keys) {
        const outer = keys.find((other) => other !== key && other.includes(key));
        if (outer) throw new Error(`flow.digest ${locale}: "${key}" is part of "${outer}"`);
      }
      return out;
    },
    props: (f) => {
      const rows = (list: string) => DIGEST_SHAPES.map((shape) => sample(list, shape));
      return {
        firstName: S('first_name'),
        workspaceName: S('workspace_name'),
        overdue: f.has('overdue') ? rows('overdue') : [],
        dueToday: rows('today'),
        dueThisWeek: rows('week'),
        timezone: 'UTC',
        date: SAMPLE_DATE,
        tasksUrl: S('tasks_url'),
        settingsUrl: S('settings_url'),
      };
    },
  };
}

/**
 * WeldDesk's scheduled report (`desk.report`): the overview (KPI rows, the
 * backlog, the top agents) or a saved report (a table per chart). The rows
 * are lists (`ShapeListSpec`); the numbers in them are formatted by Rust
 * (`weldsuite_emails::desk`, as the template's `formatReportNumber`,
 * `formatReportDuration` and `changeOf` do), so each sample number's text
 * becomes a placeholder.
 */
function deskReportSpec(): Spec {
  // Sample figures no other part of the email contains.
  const KPI = { value: 900001, change: 900002, green: 900003, red: 900004 };
  const AGENT = { csat: 910001, plain: 910002, score: 12345.5 };
  const POINT = 920001.5;
  return {
    id: 'desk.report',
    flags: ['saved', 'backlog', 'by', 'csv'],
    fields: [
      'schedule_name',
      'report_title',
      'period_label',
      'backlog_open',
      'backlog_unassigned',
      'backlog_waiting',
      'url',
      'scheduled_by',
    ],
    lists: (locale) => {
      const t = emailStrings(locale).deskReport;
      const number = (value: number) => formatReportNumber(value, locale);
      return [
        {
          list: 'kpis',
          item: 'row',
          section: 'plain',
          shapes: [
            // The figure alone (no previous figure, or none at all).
            {
              name: 'value',
              marker: String(KPI.value),
              texts: { [t.kpi.created]: S('row.label'), [String(KPI.value)]: S('row.value') },
            },
            // A change that is neither good nor bad (new tickets).
            {
              name: 'change',
              marker: String(KPI.change),
              texts: { [t.kpi.created]: S('row.label'), [String(KPI.change)]: S('row.value'), '+100%': S('row.change') },
            },
            {
              name: 'green',
              marker: String(KPI.green),
              texts: { [t.kpi.resolved]: S('row.label'), [String(KPI.green)]: S('row.value'), '+100%': S('row.change') },
            },
            {
              name: 'red',
              marker: String(KPI.red),
              texts: { [t.kpi.resolved]: S('row.label'), [String(KPI.red)]: S('row.value'), '-50%': S('row.change') },
            },
          ],
        },
        {
          list: 'agents',
          item: 'agent',
          section: 'titled',
          shapes: [
            {
              name: 'csat',
              marker: String(AGENT.csat),
              texts: { [String(AGENT.csat)]: S('agent.resolved'), [number(AGENT.score)]: S('agent.csat') },
            },
            { name: 'plain', marker: String(AGENT.plain), texts: { [String(AGENT.plain)]: S('agent.resolved') } },
          ],
        },
        {
          list: 'charts',
          item: 'chart',
          shapes: [
            {
              name: 'rows',
              marker: S('chart.title'),
              lists: [
                {
                  list: 'chart.rows',
                  item: 'point',
                  shapes: [{ name: 'row', marker: number(POINT), texts: { [number(POINT)]: S('point.value') } }],
                },
              ],
            },
            // A chart without data is one muted line.
            { name: 'empty', marker: S('empty.title'), element: 'p', texts: { [S('empty.title')]: S('chart.title') } },
          ],
        },
      ];
    },
    props: (f) => ({
      scheduleName: S('schedule_name'),
      reportTitle: f.has('saved') ? S('report_title') : null,
      periodLabel: S('period_label'),
      kpis: [
        { key: 'created', value: KPI.value, previous: null },
        { key: 'created', value: KPI.change, previous: KPI.change / 2 },
        { key: 'resolved', value: KPI.green, previous: KPI.green / 2 },
        { key: 'resolved', value: KPI.red, previous: KPI.red * 2 },
      ],
      backlog: f.has('backlog')
        ? { open: S('backlog_open'), unassigned: S('backlog_unassigned'), waiting: S('backlog_waiting') }
        : null,
      agents: [
        { name: S('agent.name'), resolved: AGENT.csat, csat: AGENT.score },
        { name: S('agent.name'), resolved: AGENT.plain, csat: null },
      ],
      charts: [
        { title: S('chart.title'), rows: [{ label: S('point.label'), value: POINT }] },
        { title: S('empty.title'), rows: [] },
      ],
      url: S('url'),
      scheduledBy: f.has('by') ? S('scheduled_by') : null,
      csvAttached: f.has('csv'),
    }),
  };
}

/**
 * WeldCalendar's attendee mail (`calendar.event`), one export per kind. The
 * time lines are `formatWhen`'s, which Rust formats (`weldsuite_emails::format_when`):
 * the samples' text becomes `{{ when }}` / `{{ was }}`. A WeldMeet join link
 * is rendered under the EU install's join page, so `isWeldMeetUrl` takes it
 * and the button reads "Join WeldMeet meeting", and that prefix is cut off
 * again around the sentinel. Rust sets the `weldmeet` flag with
 * `is_weldmeet_url`, its twin.
 */
function calendarSpecs(): Spec[] {
  const WHEN = { start: SAMPLE_DATE, end: '2001-02-03T13:00:00.000Z' };
  const WAS = { start: '2001-02-04T15:00:00.000Z', end: '2001-02-04T16:00:00.000Z' };
  const WELDMEET = 'https://app.weldsuite.eu/w/x/weldmeet/join/';
  const open = ['where', 'description', 'meeting', 'weldmeet', 'event_url'];
  const kinds: Array<{ kind: string; flags: string[] }> = [
    { kind: 'invite', flags: open },
    { kind: 'update', flags: open },
    { kind: 'reschedule', flags: ['was', ...open] },
    { kind: 'restored', flags: open },
    { kind: 'cancel', flags: ['where'] },
    { kind: 'removed', flags: ['where'] },
  ];
  const meetingUrl = (f: Set<string>): string | null => {
    if (!f.has('meeting')) return null;
    const prefix = f.has('weldmeet') ? WELDMEET : '';
    return `${prefix}${S('meeting_url')}`;
  };
  return kinds.map(({ kind, flags }) => ({
    id: 'calendar.event',
    name: `calendar.event.${kind}`,
    flags,
    fields: ['organizer_name', 'title', 'when', 'was', 'where', 'description', 'meeting_url', 'event_url'],
    multiline: ['description'],
    texts: (locale, f) => ({
      [formatWhen({ ...WHEN, locale, timeZone: 'UTC' })]: S('when'),
      ...(f.has('was') ? { [formatWhen({ ...WAS, locale, timeZone: 'UTC' })]: S('was') } : {}),
      [`${WELDMEET}${S('meeting_url')}`]: S('meeting_url'),
    }),
    props: (f) => ({
      kind,
      organizerName: S('organizer_name'),
      title: S('title'),
      description: f.has('description') ? S('description') : null,
      startTime: WHEN.start,
      endTime: WHEN.end,
      oldStartTime: f.has('was') ? WAS.start : null,
      oldEndTime: f.has('was') ? WAS.end : null,
      location: f.has('where') ? S('where') : null,
      timezone: 'UTC',
      allDay: false,
      meetingUrl: meetingUrl(f),
      eventUrl: f.has('event_url') ? S('event_url') : null,
    }),
  }));
}

/**
 * The booking portal's mail (`booking`), one export per kind (`booking.<kind>`):
 * `confirmed`, `rescheduled`, `cancelled` to the person who booked, `guest` to
 * the guests they added. The branches are where the meeting happens (`video`,
 * `phone`, `in_person`: at most one), the video join button (`join`, with
 * `video`), the host's note (`message`, confirmed only) and the signed
 * reschedule / cancel links (`links`, confirmed and rescheduled; without them
 * the mail says to reply instead). The date and the time range are written by
 * Rust (`weldsuite_emails::booking`), as is the host line: "{contact}
 * ({workspace})" when the host is a person, else the workspace's name.
 */
function bookingSpecs(): Spec[] {
  const END = '2001-02-03T13:00:00.000Z';
  const LOCATIONS = ['video', 'phone', 'in_person'];
  const kinds: Array<{ kind: 'confirmed' | 'rescheduled' | 'cancelled' | 'guest'; flags: string[] }> = [
    { kind: 'confirmed', flags: [...LOCATIONS, 'join', 'message', 'links'] },
    { kind: 'rescheduled', flags: [...LOCATIONS, 'join', 'links'] },
    { kind: 'cancelled', flags: [] },
    { kind: 'guest', flags: [...LOCATIONS, 'join'] },
  ];
  return kinds.map(({ kind, flags }) => ({
    id: 'booking',
    name: `booking.${kind}`,
    flags,
    fields: [
      'booker_name',
      'page_name',
      'workspace_name',
      'host',
      'contact',
      'date',
      'time',
      'location_value',
      'join_url',
      'message',
      'reschedule_url',
      'cancel_url',
    ],
    multiline: ['message'],
    // At most one place; a join button only for a video call.
    exclude: (f) => LOCATIONS.filter((flag) => f.has(flag)).length > 1 || (f.has('join') && !f.has('video')),
    texts: (locale) => ({
      [`${S('contact')} (${S('workspace_name')})`]: S('host'),
      [formatDate(SAMPLE_DATE, locale, 'UTC')]: S('date'),
      [formatTimeRange(SAMPLE_DATE, END, locale, 'UTC')]: S('time'),
    }),
    props: (f) => {
      let location: unknown = null;
      if (f.has('video')) location = { type: 'video', joinUrl: f.has('join') ? S('join_url') : null };
      else if (f.has('phone')) location = { type: 'phone', value: S('location_value') };
      else if (f.has('in_person')) location = { type: 'in-person', value: S('location_value') };
      return {
        kind,
        bookerName: S('booker_name'),
        bookingPageName: S('page_name'),
        workspaceName: S('workspace_name'),
        hostName: S('contact'),
        startTime: SAMPLE_DATE,
        endTime: END,
        timezone: 'UTC',
        location,
        confirmationMessage: f.has('message') ? S('message') : null,
        rescheduleUrl: f.has('links') ? S('reschedule_url') : null,
        cancelUrl: f.has('links') ? S('cancel_url') : null,
      };
    },
  }));
}

/**
 * WeldPanel's alert (one export per event: fired, resolved, test), scheduled
 * report (one per target: a report or a dashboard) and failing export mail.
 * The figures, the period and the condition are written by Rust as the shared
 * copy does (`monitor-text.ts`; `weldsuite_emails::panel_monitor`), so each
 * sample's text becomes a placeholder. A digest's blocks are a list
 * (`rows`); a block's headline figures and top rows are loops inside it
 * (`row.headline`, `row.rows`).
 */
function panelMonitorSpecs(): Spec[] {
  // Sample figures no other part of the email contains.
  const VALUE = 987654;
  const LIMIT = 876543;
  const CONDITION = { type: 'threshold' as const, operator: 'above' as const, value: 765432 };
  const PERIOD = '2001-02-03';
  const FIGURE = 990001;
  const ROW = 980001;
  const MORE = 7_654_321;
  const alerts = (['fired', 'resolved', 'test'] as const).map(
    (event): Spec => ({
      id: 'panel.alert',
      name: `panel.alert.${event}`,
      flags: ['value', 'limit', 'period'],
      fields: ['alert_name', 'project_name', 'metric', 'value', 'limit', 'period', 'condition', 'checked', 'url'],
      texts: (locale, f) => ({
        [alertConditionText(CONDITION, locale)]: S('condition'),
        ...(f.has('value') ? { [formatPanelValue(VALUE, 'number', locale)]: S('value') } : {}),
        ...(f.has('limit') ? { [formatPanelValue(LIMIT, 'number', locale)]: S('limit') } : {}),
        ...(f.has('period') ? { [formatAlertPeriod(PERIOD, 'daily', locale)]: S('period') } : {}),
        [emailStrings(locale).panel.alert.intervals.daily]: S('checked'),
      }),
      props: (f) => ({
        alertName: S('alert_name'),
        projectName: S('project_name'),
        event,
        metric: S('metric'),
        value: f.has('value') ? VALUE : null,
        bound: f.has('limit') ? LIMIT : null,
        condition: CONDITION,
        interval: 'daily',
        period: f.has('period') ? PERIOD : null,
        url: S('url'),
      }),
    }),
  );
  const digests = (['report', 'dashboard'] as const).map(
    (targetType): Spec => ({
      id: 'panel.report-digest',
      name: `panel.report-digest.${targetType}`,
      flags: ['blocks', 'more'],
      fields: ['subscription_name', 'project_name', 'target_name', 'more_count', 'url'],
      texts: (locale) => ({
        [formatPanelValue(FIGURE, 'number', locale)]: S('h.value'),
        [formatPanelValue(ROW, 'number', locale)]: S('item.value'),
        [String(MORE)]: S('more_count'),
      }),
      list: {
        flag: 'blocks',
        flags: ['link', 'failed', 'open', 'headline', 'rows'],
        fields: ['title', 'url', 'headline', 'rows'],
        row: (f, i) => ({
          title: R(i, 'title'),
          headline: f.has('headline') ? [{ label: S('h.label'), value: FIGURE, previous: null, format: 'number' }] : [],
          rows: f.has('rows') ? [{ label: S('item.label'), value: ROW, format: 'number' }] : [],
          ...(f.has('failed') ? { failed: true } : {}),
          ...(f.has('open') ? { openOnly: true } : {}),
          url: f.has('link') ? R(i, 'url') : null,
        }),
        seamAfter: (locale) => {
          const t = emailStrings(locale).panel.reportDigest;
          return targetType === 'dashboard' ? t.introDashboard : t.introReport;
        },
        inner: [
          { flag: 'headline', list: 'headline', item: 'h', marker: S('h.label') },
          { flag: 'rows', list: 'rows', item: 'item', marker: S('item.label') },
        ],
      },
      props: (f, rows) => ({
        subscriptionName: S('subscription_name'),
        projectName: S('project_name'),
        targetType,
        targetName: S('target_name'),
        blocks: rows,
        ...(f.has('more') ? { moreCount: MORE } : {}),
        url: S('url'),
      }),
    }),
  );
  const failing: Spec = {
    id: 'panel.export-failing',
    flags: ['error'],
    fields: ['export_name', 'project_name', 'bucket', 'failures', 'last_error', 'url'],
    props: (f) => ({
      exportName: S('export_name'),
      projectName: S('project_name'),
      bucket: S('bucket'),
      failures: S('failures'),
      lastError: f.has('error') ? S('last_error') : null,
      url: S('url'),
    }),
  };
  return [...alerts, ...digests, failing];
}

// ── helpers ─────────────────────────────────────────────────────────────────

/** JSON with object keys sorted, so a reordering in TypeScript is not a diff. */
function stableJson(value: unknown): string {
  const sort = (v: unknown): unknown => {
    if (Array.isArray(v)) return v.map(sort);
    if (v && typeof v === 'object') {
      return Object.fromEntries(
        Object.entries(v as Record<string, unknown>)
          .sort(([a], [b]) => (a < b ? -1 : 1))
          .map(([k, val]) => [k, sort(val)]),
      );
    }
    return v;
  };
  return `${JSON.stringify(sort(value), null, 2)}\n`;
}

/** React's text escaping, undone. */
function unescapeHtml(html: string): string {
  return html
    .replaceAll('&lt;', '<')
    .replaceAll('&gt;', '>')
    .replaceAll('&quot;', '"')
    .replaceAll('&#x27;', "'")
    .replaceAll('&amp;', '&');
}

/** Every subset of `flags`, as sets, in a stable order. */
function combinations(flags: string[]): Set<string>[] {
  const out: Set<string>[] = [];
  for (let mask = 0; mask < 1 << flags.length; mask++) {
    out.push(new Set(flags.filter((_, i) => mask & (1 << i))));
  }
  return out;
}

function variantKey(spec: Spec, flags: Set<string>): string {
  return spec.flags.filter((f) => flags.has(f)).join('+');
}

function guard(text: string, where: string): void {
  if (/\{\{|\{%|\{#/.test(text)) throw new Error(`${where}: rendered output already contains minijinja syntax`);
}

function assertClean(text: string, where: string): void {
  const at = text.indexOf('⟦');
  if (at >= 0) throw new Error(`${where}: a sentinel was left: ${text.slice(at, at + 40)}`);
  const brand = BRAND_SENTINELS.find((sentinel) => text.includes(sentinel));
  if (brand) throw new Error(`${where}: the brand sentinel ${brand} was left`);
}

type Mode = 'html' | 'text' | 'plain';

/**
 * Sentinels → placeholders. `html`: autoescaped, multiline fields through the
 * `multiline` filter (React's `<span>line<br/></span>` per line); `text`:
 * whitespace collapsed as html-to-text does (`collapse`, `text_lines`);
 * `plain`: as is (subject, preview, footer).
 */
function placeholders(
  text: string,
  mode: Mode,
  multiline: string[],
  dates: Record<string, string>,
  locale: EmailLocale,
  texts: Record<string, string> = {},
): string {
  let out = text;
  for (const [literal, replacement] of Object.entries(texts)) out = out.replaceAll(literal, replacement);
  for (const [, name] of Object.entries(dates)) {
    out = out.replaceAll(formatDate(SAMPLE_DATE, locale, 'UTC'), `{{ ${name} }}`);
  }
  for (const name of multiline) {
    if (mode === 'html') out = out.replaceAll(`<span>${S(name)}</span>`, `{{ ${name}|multiline }}`);
    else if (mode === 'text') out = out.replaceAll(S(name), `{{ ${name}|text_lines }}`);
  }
  // A list row's field is `⟦row.label⟧`: the loop variable and its field.
  out = out.replace(/⟦([\w.]+)⟧/g, (_, name: string) => (mode === 'text' ? `{{ ${name}|collapse }}` : `{{ ${name} }}`));
  if (mode === 'html') out = out.replaceAll(ACCENT, '{{ accent }}');
  return out;
}

// ── lists ───────────────────────────────────────────────────────────────────

/** React's text escaping (`escapeTextForBrowser`), as a sample text sits in the HTML. */
function escapeHtml(text: string): string {
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#x27;');
}

/** Where `needle` is in `text`; it must be there exactly once. */
function indexOfOnce(text: string, needle: string, where: string): number {
  const at = text.indexOf(needle);
  if (at < 0) throw new Error(`${where}: "${needle}" is not in the render`);
  if (text.indexOf(needle, at + needle.length) >= 0) throw new Error(`${where}: "${needle}" is in the render more than once`);
  return at;
}

/** Every `<tag>…</tag>` element of `html`, as `[start, end)`. */
function elementsOf(html: string, tag: string): Array<[number, number]> {
  const ranges: Array<[number, number]> = [];
  const open: number[] = [];
  for (const match of html.matchAll(new RegExp(`<${tag}[ >]|</${tag}>`, 'g'))) {
    if (match[0].startsWith('</')) {
      const start = open.pop();
      if (start === undefined) throw new Error(`a </${tag}> without its <${tag}>`);
      ranges.push([start, match.index + match[0].length]);
    } else open.push(match.index);
  }
  return ranges;
}

/** The smallest `tag` element for which `fits` holds. */
function innermost(html: string, tag: string, fits: (start: number, end: number) => boolean, where: string): [number, number] {
  const found = elementsOf(html, tag)
    .filter(([start, end]) => fits(start, end))
    .sort((a, b) => a[1] - a[0] - (b[1] - b[0]))[0];
  if (!found) throw new Error(`${where}: no <${tag}> around the row`);
  return found;
}

/** A row's sample texts as sentinels; each text is in the row exactly once. */
function rowSentinels(row: string, shape: ShapeSpec, escape: (text: string) => string, where: string): string {
  let out = row;
  for (const [text, sentinel] of Object.entries(shape.texts ?? {})) {
    const at = indexOfOnce(out, escape(text), `${where} ${shape.name}`);
    out = out.slice(0, at) + sentinel + out.slice(at + escape(text).length);
  }
  return out;
}

/** A row behind the test for its shape: `if` for the first shape, `elif` for the others. */
function shapeBranch(list: ShapeListSpec, row: string, i: number): string {
  const keyword = i === 0 ? 'if' : 'elif';
  return `{% ${keyword} ${list.item}.shape == "${list.shapes[i]!.name}" %}${row}`;
}

/** The loop over a list's rows, each shape behind its `shape`. */
function loopOf(list: ShapeListSpec, rows: string[]): string {
  const body = rows.length === 1 ? rows[0]! : rows.map((row, i) => shapeBranch(list, row, i)).join('') + '{% endif %}';
  return `{% for ${list.item} in ${list.list} %}${body}{% endfor %}`;
}

/** The shapes' rows must follow each other in the render, in the order given. */
function adjacent(ranges: Array<[number, number]>, list: ShapeListSpec, where: string): [number, number] {
  ranges.forEach(([start], i) => {
    if (i > 0 && start !== ranges[i - 1]![1]) throw new Error(`${where}: the rows of ${list.list} do not follow each other`);
  });
  return [ranges[0]![0], ranges.at(-1)![1]];
}

/** `html` with each list's sample rows replaced by a loop (see `ShapeListSpec`). */
function loopHtml(html: string, lists: ShapeListSpec[], where: string): string {
  let out = html;
  for (const list of lists) {
    const at = `${where} ${list.list}`;
    const ranges = list.shapes.map((shape) => {
      const marker = indexOfOnce(out, escapeHtml(shape.marker), at);
      return innermost(out, shape.element ?? 'table', (start, end) => start <= marker && marker < end, at);
    });
    let [start, end] = adjacent(ranges, list, at);
    const rows = list.shapes.map((shape, i) => {
      const row = out.slice(ranges[i]![0], ranges[i]![1]);
      return rowSentinels(shape.lists ? loopHtml(row, shape.lists, at) : row, shape, escapeHtml, at);
    });
    let loop = loopOf(list, rows);
    if (list.section) {
      const [from, to] = innermost(out, 'table', (s, e) => s < start && end < e, at);
      loop = `{% if ${list.list} %}${out.slice(from, start)}${loop}${out.slice(end, to)}{% endif %}`;
      [start, end] = [from, to];
    }
    out = out.slice(0, start) + loop + out.slice(end);
  }
  return out;
}

/** A row's one sample item (`InnerListSpec`), the innermost table around its marker, as a loop. */
function innerLoopHtml(body: string, inner: InnerListSpec, where: string): string {
  const marker = indexOfOnce(body, inner.marker, where);
  const [start, end] = innermost(body, 'table', (s, e) => s <= marker && marker < e, where);
  return `${body.slice(0, start)}{% for ${inner.item} in row.${inner.list} %}${body.slice(start, end)}{% endfor %}${body.slice(end)}`;
}

/**
 * The same in the plain text: the item's line with the blank line after it
 * (or, at the end of the row, the one before it) repeats.
 */
function innerLoopText(body: string, inner: InnerListSpec, where: string): string {
  const at = indexOfOnce(body, inner.marker, where);
  let lineStart = body.lastIndexOf('\n', at) + 1;
  // A loop an earlier list closed on this line stays before it.
  while (body.startsWith('{%', lineStart)) lineStart = body.indexOf('%}', lineStart) + 2;
  const newline = body.indexOf('\n', at);
  const lineEnd = newline < 0 ? body.length : newline;
  let [start, end] = [lineStart, lineEnd];
  if (body.startsWith(TEXT_ROW_END, lineEnd)) end = lineEnd + TEXT_ROW_END.length;
  else if (lineStart >= TEXT_ROW_END.length && body.slice(lineStart - TEXT_ROW_END.length, lineStart) === TEXT_ROW_END) start = lineStart - TEXT_ROW_END.length;
  else throw new Error(`${where}: the item ${inner.marker} is not a line of its own`);
  return `${body.slice(0, start)}{% for ${inner.item} in row.${inner.list} %}${body.slice(start, end)}{% endfor %}${body.slice(end)}`;
}

/** html-to-text writes every row as a line of its own, a blank line after it. */
const TEXT_ROW_END = '\n\n';

/** The line `marker` is on, with the blank line after it, as `[start, end)`. */
function textLine(text: string, marker: string, where: string): [number, number] {
  const at = indexOfOnce(text, marker, where);
  const before = text.lastIndexOf(TEXT_ROW_END, at);
  const after = text.indexOf(TEXT_ROW_END, at);
  if (after < 0) throw new Error(`${where}: a list is the last line of the plain text`);
  return [before < 0 ? 0 : before + TEXT_ROW_END.length, after + TEXT_ROW_END.length];
}

/** A row in the plain text: its own line, and the lines of the lists inside it. */
function textRow(text: string, shape: ShapeSpec, where: string): [number, number] {
  const [start, own] = textLine(text, shape.marker, where);
  const ends = (shape.lists ?? []).flatMap((list) => list.shapes.map((inner) => textRow(text, inner, where)[1]));
  return [start, Math.max(own, ...ends)];
}

/** The plain text with each list's sample rows replaced by a loop. */
function loopText(text: string, lists: ShapeListSpec[], where: string): string {
  let out = text;
  // The last list first: a loop's closing tags sit at the start of the line
  // after it, so the lines above a list must still be as they were rendered.
  for (const list of [...lists].reverse()) {
    const at = `${where} ${list.list} (text)`;
    const ranges = list.shapes.map((shape) => textRow(out, shape, at));
    let [start, end] = adjacent(ranges, list, at);
    const rows = list.shapes.map((shape, i) => {
      const row = out.slice(ranges[i]![0], ranges[i]![1]);
      return rowSentinels(shape.lists ? loopText(row, shape.lists, at) : row, shape, (plain) => plain, at);
    });
    let loop = loopOf(list, rows);
    if (list.section) {
      // The title line above the rows belongs to the section.
      const from = list.section === 'titled' ? out.lastIndexOf(TEXT_ROW_END, start - TEXT_ROW_END.length - 1) + TEXT_ROW_END.length : start;
      loop = `{% if ${list.list} %}${out.slice(from, start)}${loop}{% endif %}`;
      start = from;
    }
    out = out.slice(0, start) + loop + out.slice(end);
  }
  return out;
}

// ── layouts ─────────────────────────────────────────────────────────────────

async function layoutHtml(locale: EmailLocale, brand: BrandKey, preview: string, footer: string | undefined): Promise<string> {
  return renderHtml(
    createElement(EmailLayout, { brand: brandOf(brand), locale, preview, footer, children: S('__content') }),
  );
}

/** The layout as a minijinja template: preview, footer, content and brand as placeholders. */
async function layoutTemplate(locale: EmailLocale, brand: BrandKey, withFooter: boolean): Promise<string> {
  const html = await layoutHtml(locale, brand, S('__preview'), withFooter ? S('__footer') : undefined);
  guard(html, `layout ${locale}/${brand}`);
  const marker = S('__preview');
  const filler = leadingFiller(html.slice(html.indexOf(marker) + marker.length));
  const preview = marker + filler;
  const out = html
    .replace(preview, '{{ __preview|preview_block }}')
    .replace(S('__footer'), '{{ __footer }}')
    .replace(S('__content'), '{{ __content }}')
    .replaceAll(S('__brand_name'), '{{ __brand_name }}')
    .replaceAll(LOGO, '{{ __logo_url }}');
  assertClean(out, `layout ${locale}/${brand}`);
  return out;
}

// ── variants ────────────────────────────────────────────────────────────────

interface Variant {
  subject: string;
  preview: string;
  footer: string | null;
  html: string;
  text: Record<BrandKey, string>;
}

/** Split a full render into layout and content, given the layout around it. */
async function splitContent(full: string, locale: EmailLocale, brand: BrandKey, where: string) {
  const opening = 'data-skip-in-text="true">';
  const start = full.indexOf(opening);
  if (start < 0) throw new Error(`${where}: no inbox preview found`);
  const afterOpening = full.slice(start + opening.length);
  const preview = unescapeHtml(afterOpening.slice(0, afterOpening.indexOf('<')));

  const [a, b] = (await layoutHtml(locale, brand, preview, undefined)).split(S('__content'));
  if (a !== undefined && b !== undefined && full.startsWith(a) && full.endsWith(b)) {
    return { preview, footer: null, content: full.slice(a.length, full.length - b.length) };
  }
  const [fa, fb] = (await layoutHtml(locale, brand, preview, S('__footer'))).split(S('__content'));
  const [b1, b2] = (fb ?? '').split(S('__footer'));
  if (fa === undefined || b1 === undefined || b2 === undefined || !full.startsWith(fa) || !full.endsWith(b2)) {
    throw new Error(`${where}: the render does not fit the layout`);
  }
  const rest = full.slice(fa.length, full.length - b2.length);
  const at = rest.lastIndexOf(b1);
  const footerHtml = rest.slice(at + b1.length);
  if (footerHtml.includes('<')) throw new Error(`${where}: the footer is not plain text`);
  return { preview, footer: unescapeHtml(footerHtml), content: rest.slice(0, at) };
}

/** One render, split into its parts, still in sentinel form. */
interface Sentinels {
  subject: string;
  preview: string;
  footer: string | null;
  content: string;
  text: string;
}

async function sentinels(
  spec: Spec,
  locale: EmailLocale,
  flags: Set<string>,
  brand: BrandKey,
  rows: unknown[],
  where: string,
): Promise<Sentinels> {
  const template = templates[spec.id] as unknown as EmailTemplate<Record<string, unknown>>;
  const rendered = await renderTemplate(template, spec.props(flags, rows), { locale, brand: brandOf(brand) });
  guard(rendered.html, where);
  guard(rendered.text, where);
  const parts = await splitContent(rendered.html, locale, brand, `${where} ${brand}`);
  // A template with several lists (`lists`): its sample rows become loops here; any other is left as rendered.
  const lists = spec.lists?.(locale, flags) ?? [];
  const out: Sentinels = {
    subject: rendered.subject,
    preview: parts.preview,
    footer: parts.footer,
    content: loopHtml(parts.content, lists, where),
    text: loopText(rendered.text, lists, where),
  };
  for (const [literal, replacement] of Object.entries(spec.list?.counted?.(locale, rows.length) ?? {})) {
    out.subject = out.subject.replaceAll(literal, replacement);
    out.preview = out.preview.replaceAll(literal, replacement);
    out.footer = out.footer === null ? null : out.footer.replaceAll(literal, replacement);
    out.content = out.content.replaceAll(literal, replacement);
    out.text = out.text.replaceAll(literal, replacement);
  }
  return out;
}

function commonPrefixLength(a: string, b: string): number {
  let i = 0;
  while (i < a.length && i < b.length && a[i] === b[i]) i++;
  return i;
}

/** The last character of `text`, or its last sentinel whole. */
function lastUnit(text: string): string {
  return text.endsWith('⟧') && text.includes('⟦') ? text.slice(text.lastIndexOf('⟦')) : text.slice(-1);
}

/**
 * The part a list's second row added: `one` is prefix + row 0 + suffix,
 * `two` prefix + row 0 + row 1 + suffix. The row comes back with generic
 * sentinels (`⟦r_field⟧`). Where the row could start a little earlier or
 * later (it ends as the text before it ends, or starts as the text after it
 * starts) the earliest start is taken, so every row variant splits the same.
 */
function splitRows(one: string, two: string, where: string): { prefix: string; row: string; suffix: string } {
  const at = commonPrefixLength(one, two);
  let suffix = one.slice(at);
  const rest = two.slice(at);
  if (!rest.endsWith(suffix)) throw new Error(`${where}: a second row does not insert into the render`);
  const second = rest.slice(0, rest.length - suffix.length);
  const first = second.replaceAll('⟦r1_', '⟦r0_');
  const head = one.slice(0, at);
  if (second === '' || !head.endsWith(first)) throw new Error(`${where}: the rows do not repeat`);
  let prefix = head.slice(0, head.length - first.length);
  let row = second.replaceAll('⟦r1_', '⟦r_');
  for (;;) {
    const unit = lastUnit(prefix);
    if (unit === '' || unit !== lastUnit(row) || row.length <= unit.length) break;
    prefix = prefix.slice(0, -unit.length);
    row = unit + row.slice(0, -unit.length);
    suffix = unit + suffix;
  }
  // Then forward to the next tag or line, so a row reads as whole tags.
  while (row.length > 1 && row[0] !== '<' && row[0] !== '\n' && row[0] !== '⟦' && row[0] === suffix[0]) {
    prefix += row[0];
    row = row.slice(1) + row[0];
    suffix = suffix.slice(1);
  }
  return { prefix, row, suffix };
}

/** Where rows go in a render without them: after the first `close` after `text`. */
function seamOf(none: string, text: string, close: string, where: string): number {
  const at = indexOfOnce(none, text, `${where} seam`);
  const end = none.indexOf(close, at + text.length);
  if (end < 0) throw new Error(`${where}: nothing closes the element before the rows`);
  return end + close.length;
}

/**
 * `splitRows` for rows whose variants differ at their edges: the frame is the
 * render without rows (`none`), cut at `at` (`seamOf`), so every row
 * variant shares it.
 */
function splitAtSeam(none: string, one: string, two: string, at: number, where: string): { prefix: string; row: string; suffix: string } {
  const prefix = none.slice(0, at);
  const suffix = none.slice(at);
  if (!one.startsWith(prefix) || !one.endsWith(suffix) || one.length <= none.length) throw new Error(`${where}: a row does not insert into the render`);
  const first = one.slice(at, one.length - suffix.length);
  if (two !== prefix + first + first.replaceAll('⟦r0_', '⟦r1_') + suffix) throw new Error(`${where}: the rows do not repeat`);
  return { prefix, row: first.replaceAll('⟦r0_', '⟦r_'), suffix };
}

/** Row `i` of a row in generic form. */
const rowAt = (row: string, i: number) => row.replaceAll('⟦r_', `⟦r${i}_`);

/** The list as a loop: one body, or a branch per row variant (`row.v`). */
function loop(bodies: Map<string, string>, mode: Mode, convert: (text: string) => string): string {
  const fill = (row: string) =>
    convert(row.replace(/⟦r_(\w+)⟧/g, (_, name: string) => (mode === 'text' ? `{{ row.${name}|collapse }}` : `{{ row.${name} }}`)));
  const branch = ([key, row]: [string, string], i: number) => `{% ${i === 0 ? 'if' : 'elif'} row.v == "${key}" %}${fill(row)}`;
  const entries = [...bodies];
  const body = entries.length === 1 ? fill(entries[0]![1]) : `${entries.map(branch).join('')}{% endif %}`;
  return `{% for row in rows %}${body}{% endfor %}`;
}

/**
 * A variant with a list, for one brand: the loop derived from renders with
 * one and two rows of each row variant, then checked against a render with
 * rows of every variant in turn.
 */
async function listSentinels(spec: Spec, list: ListSpec, locale: EmailLocale, flags: Set<string>, brand: BrandKey, where: string) {
  const kinds = combinations(list.flags);
  const key = (rowFlags: Set<string>) => list.flags.filter((f) => rowFlags.has(f)).join('+');
  type Outside = Pick<Sentinels, 'subject' | 'preview' | 'footer'>;
  type Frame = { content: [string, string]; text: [string, string] };
  let shared: Outside | undefined;
  let frame: Frame | undefined;
  const content = new Map<string, string>();
  const text = new Map<string, string>();
  // Rows whose variants start and end with different elements (a digest's
  // blocks) are cut where the render without rows has its seam.
  const empty = list.seamAfter ? await sentinels(spec, locale, flags, brand, [], `${where} no rows`) : null;
  const seamText = list.seamAfter?.(locale) ?? '';
  for (const kind of kinds) {
    const k = key(kind);
    const one = await sentinels(spec, locale, flags, brand, [list.row(kind, 0)], `${where} row [${k}]`);
    const two = await sentinels(spec, locale, flags, brand, [list.row(kind, 0), list.row(kind, 1)], `${where} rows [${k}]`);
    const c = empty
      ? splitAtSeam(empty.content, one.content, two.content, seamOf(empty.content, escapeHtml(seamText), '</p>', `${where} html`), `${where} [${k}] html`)
      : splitRows(one.content, two.content, `${where} [${k}] html`);
    const t = empty
      ? splitAtSeam(empty.text, one.text, two.text, seamOf(empty.text, seamText, TEXT_ROW_END, `${where} text`), `${where} [${k}] text`)
      : splitRows(one.text, two.text, `${where} [${k}] text`);
    const outside: Outside = { subject: one.subject, preview: one.preview, footer: one.footer };
    const twoOutside: Outside = { subject: two.subject, preview: two.preview, footer: two.footer };
    if (JSON.stringify(outside) !== JSON.stringify(twoOutside)) throw new Error(`${where}: subject, preview or footer depends on the rows`);
    const around: Frame = { content: [c.prefix, c.suffix], text: [t.prefix, t.suffix] };
    shared ??= outside;
    frame ??= around;
    if (JSON.stringify(shared) !== JSON.stringify(outside) || JSON.stringify(frame) !== JSON.stringify(around)) {
      throw new Error(`${where}: the row variant [${k}] changes what is around the list`);
    }
    content.set(k, c.row);
    text.set(k, t.row);
  }
  // Rows of every variant in turn (each twice, at most nine): the loop must give the same render.
  const order = [...kinds, ...kinds].slice(0, 9);
  const mixed = await sentinels(spec, locale, flags, brand, order.map((kind, i) => list.row(kind, i)), `${where} mixed rows`);
  const expect = (parts: [string, string], rows: Map<string, string>) =>
    parts[0] + order.map((kind, i) => rowAt(rows.get(key(kind))!, i)).join('') + parts[1];
  if (expect(frame!.content, content) !== mixed.content) throw new Error(`${where}: the html loop does not reproduce a render with mixed rows`);
  if (expect(frame!.text, text) !== mixed.text) throw new Error(`${where}: the text loop does not reproduce a render with mixed rows`);
  return { shared: shared!, frame: frame!, content, text };
}

/** The parts of a variant every brand must render alike, placeholders in. */
type VariantParts = { subject: string; preview: string; footer: string | null; content: string };

/** What a variant's renders share across the brands. */
interface VariantContext {
  spec: Spec;
  /** The list, when this variant has one. */
  list: ListSpec | undefined;
  locale: EmailLocale;
  flags: Set<string>;
  where: string;
  /** Turns the sentinels in a rendered part into template placeholders. */
  ph: (value: string, mode: Mode) => string;
}

type ListParts = Awaited<ReturnType<typeof listSentinels>>;

/** The list's nested loops: each row body that carries an inner flag gets that inner list's loop. */
function applyInnerLoops(derived: ListParts, list: ListSpec, where: string): void {
  for (const inner of list.inner ?? []) {
    for (const [key, body] of derived.content) {
      if (key.split('+').includes(inner.flag)) derived.content.set(key, innerLoopHtml(body, inner, `${where} [${key}]`));
    }
    for (const [key, body] of derived.text) {
      if (key.split('+').includes(inner.flag)) derived.text.set(key, innerLoopText(body, inner, `${where} [${key}] text`));
    }
  }
}

/** {@link brandVariant} for a variant with a list: the frame around one loop over the rows. */
async function listBrandVariant(
  ctx: VariantContext,
  list: ListSpec,
  brand: BrandKey,
): Promise<{ variant: VariantParts; text: string }> {
  const { spec, locale, flags, where, ph } = ctx;
  const derived = await listSentinels(spec, list, locale, flags, brand, where);
  applyInnerLoops(derived, list, where);
  const variant: VariantParts = {
    subject: ph(derived.shared.subject, 'plain'),
    preview: ph(derived.shared.preview, 'plain'),
    footer: derived.shared.footer === null ? null : ph(derived.shared.footer, 'plain'),
    content:
      ph(derived.frame.content[0], 'html') + loop(derived.content, 'html', (v) => ph(v, 'html')) + ph(derived.frame.content[1], 'html'),
  };
  return {
    variant,
    text: ph(derived.frame.text[0], 'text') + loop(derived.text, 'text', (v) => ph(v, 'text')) + ph(derived.frame.text[1], 'text'),
  };
}

/** One brand's render of a variant, placeholders in: the brand-independent parts, and the text. */
async function brandVariant(ctx: VariantContext, brand: BrandKey): Promise<{ variant: VariantParts; text: string }> {
  const { spec, list, locale, flags, where, ph } = ctx;
  if (list) return listBrandVariant(ctx, list, brand);
  const parts = await sentinels(spec, locale, flags, brand, [], where);
  const variant: VariantParts = {
    subject: ph(parts.subject, 'plain'),
    preview: ph(parts.preview, 'plain'),
    footer: parts.footer === null ? null : ph(parts.footer, 'plain'),
    content: ph(parts.content, 'html'),
  };
  return { variant, text: ph(parts.text, 'text') };
}

async function exportVariant(spec: Spec, locale: EmailLocale, flags: Set<string>): Promise<Variant> {
  const multiline = spec.multiline ?? [];
  const dates = Object.fromEntries(Object.entries(spec.dates ?? {}).filter(([flag]) => flags.has(flag)));
  const where = `${spec.name ?? spec.id} ${locale} [${variantKey(spec, flags)}]`;
  const texts = spec.texts?.(locale, flags) ?? {};
  const ph = (value: string, mode: Mode) => placeholders(value, mode, multiline, dates, locale, texts);
  const list = spec.list && flags.has(spec.list.flag) ? spec.list : undefined;
  const ctx: VariantContext = { spec, list, locale, flags, where, ph };

  const text = {} as Record<BrandKey, string>;
  let canonical: VariantParts | undefined;
  // The workspace brand first: its content carries the {{ accent }} placeholder.
  for (const brand of ['workspace', 'workspace_logo', 'weldsuite'] as const) {
    const rendered = await brandVariant(ctx, brand);
    const variant = rendered.variant;
    text[brand] = rendered.text;
    // The WeldSuite brand has the theme accent where the others have the
    // placeholder; Rust passes the theme accent for it.
    const expected =
      canonical && brand === 'weldsuite' ? { ...canonical, content: canonical.content.replaceAll('{{ accent }}', theme.color.accent) } : canonical;
    if (!canonical) canonical = variant;
    else if (JSON.stringify(expected) !== JSON.stringify(variant)) {
      throw new Error(`${where}: the content depends on the brand (${brand}); it needs brand placeholders`);
    }
    assertClean(text[brand], `${where} ${brand} text`);
  }
  const { subject, preview, footer, content } = canonical!;
  for (const [part, value] of Object.entries({ subject, preview, footer: footer ?? '', content })) {
    assertClean(value, `${where} ${part}`);
  }
  return { subject, preview, footer, html: content, text };
}

// ── main ────────────────────────────────────────────────────────────────────

type LayoutPair = { plain: string; footer: string };

/** A locale's layout per brand, with and without a footer. */
async function localeLayouts(locale: EmailLocale): Promise<Record<string, LayoutPair>> {
  const layouts: Record<string, LayoutPair> = {};
  for (const brand of BRANDS) {
    layouts[brand] = {
      plain: await layoutTemplate(locale, brand, false),
      footer: await layoutTemplate(locale, brand, true),
    };
  }
  return layouts;
}

/** One layout per hand-kept locale and brand, with and without a footer. */
async function exportLayouts(): Promise<string> {
  const layouts: Record<string, Record<string, LayoutPair>> = {};
  for (const locale of HAND_KEPT) layouts[locale] = await localeLayouts(locale);
  return stableJson({ theme: { accent: theme.color.accent }, layouts });
}

/** Every variant of a template in one locale, by variant key. */
async function templateVariants(spec: Spec, locale: EmailLocale): Promise<Record<string, Variant>> {
  const variants: Record<string, Variant> = {};
  for (const flags of combinations(spec.flags)) {
    if (spec.exclude?.(flags)) continue;
    variants[variantKey(spec, flags)] = await exportVariant(spec, locale, flags);
  }
  return variants;
}

/** A memory language's file: its layouts and every template's variants. */
async function exportMemoryLocale(locale: EmailLocale): Promise<string> {
  const templates: Record<string, Record<string, Variant>> = {};
  for (const spec of SPECS) templates[spec.name ?? spec.id] = await templateVariants(spec, locale);
  return stableJson({ locale, layouts: await localeLayouts(locale), templates });
}

/** A template: what Rust needs to know of it, and its variants in the hand-kept locales. */
async function exportTemplate(spec: Spec): Promise<string> {
  const variants: Record<string, Record<string, Variant>> = {};
  for (const locale of HAND_KEPT) variants[locale] = await templateVariants(spec, locale);
  if (spec.list && spec.lists) throw new Error(`${spec.name ?? spec.id}: a template has "list" or "lists", not both`);
  const list = spec.list ? { flag: spec.list.flag, flags: spec.list.flags, fields: spec.list.fields } : undefined;
  // A template with several lists: the lists and their rows' shapes (documentation for the Rust side, like `fields`).
  const shapesOf = (lists: ShapeListSpec[]): Record<string, string[]> =>
    Object.assign(
      {},
      ...lists.map((shaped) => ({
        [shaped.list]: shaped.shapes.map((shape) => shape.name),
        ...shapesOf(shaped.shapes.flatMap((shape) => shape.lists ?? [])),
      })),
    ) as Record<string, string[]>;
  const lists = spec.lists ? shapesOf(spec.lists('en', new Set())) : undefined;
  return stableJson({ id: spec.name ?? spec.id, flags: spec.flags, fields: spec.fields, multiline: spec.multiline ?? [], list, lists, variants });
}

/**
 * What the TypeScript renderer writes for each template's preview props:
 * weldsuite-emails' tests must render the same.
 */
async function renderCases(): Promise<string> {
  const cases: unknown[] = [];
  const done = new Set<string>();
  for (const spec of SPECS) {
    // A template exported as several specs has its previews once.
    if (done.has(spec.id)) continue;
    done.add(spec.id);
    const template = templates[spec.id] as unknown as EmailTemplate<Record<string, unknown>>;
    for (const [name, preview] of Object.entries(template.previews)) {
      for (const locale of CASE_LOCALES) {
        const brand = preview.brand ?? template.defaultBrand;
        // A brand without the "Sent via WeldSuite" line has no exported layout
        // (weldsuite-emails' "Not supported yet"): no case for it.
        if ((brand as { poweredBy?: boolean }).poweredBy === false) continue;
        const expected = await renderEmail(spec.id, preview.props as never, { locale, brand });
        cases.push({ template: spec.id, preview: name, locale, brand, props: preview.props, expected });
      }
    }
  }
  return stableJson(cases);
}

/** Files that differ from what is on disk; written unless `check`. */
function sync(files: Map<string, string>, check: boolean): string[] {
  const stale: string[] = [];
  for (const [name, content] of files) {
    const file = path.join(outDir, name);
    const current = existsSync(file) ? readFileSync(file, 'utf8').replace(/\r\n/g, '\n') : null;
    if (current === content) continue;
    stale.push(name);
    if (!check) {
      mkdirSync(path.dirname(file), { recursive: true });
      writeFileSync(file, content);
    }
  }
  return stale;
}

/** A template exported before and dropped from SPECS since, or a language no longer registered. */
function orphans(exported: Set<string>): string[] {
  const stale: string[] = [];
  for (const folder of ['templates', 'locales']) {
    const dir = path.join(outDir, folder);
    if (!existsSync(dir)) continue;
    for (const name of readdirSync(dir)) {
      if (!exported.has(`${folder}/${name}`)) stale.push(`${folder}/${name} (no longer exported; delete it)`);
    }
  }
  return stale;
}

/** How a worker reports its stale files: the last line of its output. */
const STALE_LINE = 'rust-emails stale: ';

/**
 * The memory languages' files, written (or checked) by worker processes: each
 * language takes as long to render as a hand-kept one, so one process would
 * take ten minutes for all of them.
 */
async function syncMemoryInWorkers(check: boolean): Promise<string[]> {
  const count = Math.max(1, Math.min(8, MEMORY.length, availableParallelism() - 1));
  const shares = Array.from({ length: count }, (_, i) => MEMORY.filter((_, j) => j % count === i));
  const run = (share: readonly EmailLocale[]) =>
    new Promise<string[]>((resolve, reject) => {
      const args = [...process.execArgv, process.argv[1]!, '--memory-locales', share.join(','), ...(check ? ['--check'] : [])];
      const child = spawn(process.execPath, args, { stdio: ['ignore', 'pipe', 'inherit'] });
      let output = '';
      child.stdout.setEncoding('utf8').on('data', (chunk: string) => (output += chunk));
      child.on('error', reject);
      child.on('close', (code) => {
        const line = output.split('\n').find((l) => l.startsWith(STALE_LINE));
        if (code !== 0 || !line) reject(new Error(`the worker for ${share.join(', ')} failed (exit ${code})`));
        else resolve(JSON.parse(line.slice(STALE_LINE.length)) as string[]);
      });
    });
  return (await Promise.all(shares.map(run))).flat();
}

/** A worker's share of the memory languages (`--memory-locales de,pl`). */
async function memoryWorker(locales: readonly EmailLocale[], check: boolean): Promise<void> {
  const files = new Map<string, string>();
  for (const locale of locales) files.set(`locales/${locale}.json`, await exportMemoryLocale(locale));
  console.log(`${STALE_LINE}${JSON.stringify(sync(files, check))}`);
}

/** An `emails.ts` in a locale folder that `EMAIL_REGISTRY` does not list would never be sent. */
function assertRegistered(): void {
  const localesDir = path.join(repo, 'packages', 'core', 'i18n', 'src', 'locales');
  const missing = readdirSync(localesDir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && existsSync(path.join(localesDir, entry.name, 'emails.ts')))
    .map((entry) => entry.name)
    .filter((code) => !(LOCALES as readonly string[]).includes(code));
  if (missing.length > 0) {
    console.error(
      `locales/${missing.join(', ')}/emails.ts is not registered: add it to EMAIL_REGISTRY in packages/core/emails/src/i18n.ts ` +
        '(and its export in packages/core/i18n/package.json).',
    );
    process.exit(1);
  }
}

async function main() {
  const check = process.argv.includes('--check');
  const worker = process.argv.indexOf('--memory-locales');
  if (worker !== -1) {
    const asked = (process.argv[worker + 1] ?? '').split(',');
    const unknown = asked.filter((locale) => !(MEMORY as readonly string[]).includes(locale));
    if (unknown.length) throw new Error(`not a memory language: ${unknown.join(', ')}`);
    await memoryWorker(asked as EmailLocale[], check);
    return;
  }
  assertRegistered();
  const memory = syncMemoryInWorkers(check);
  // Without a handler, a worker failing before this process awaits it would end the run unexplained.
  memory.catch(() => undefined);
  const files = new Map<string, string>();
  files.set('layouts.json', await exportLayouts());
  for (const spec of SPECS) files.set(`templates/${spec.name ?? spec.id}.json`, await exportTemplate(spec));
  for (const locale of LOCALES) files.set(`strings.${locale}.json`, stableJson(emailStrings(locale)));
  const caseFile = path.join(repo, 'rust', 'crates', 'emails', 'tests', 'fixtures', 'render-cases.json');
  files.set(path.relative(outDir, caseFile).split(path.sep).join('/'), await renderCases());

  const exported = new Set([...files.keys(), ...MEMORY.map((locale) => `locales/${locale}.json`)]);
  const stale = [...sync(files, check), ...(await memory), ...orphans(exported)];
  if (!check) {
    console.log(`Wrote ${stale.length} changed file(s) of ${exported.size} under rust/catalogs/emails.`);
    return;
  }
  if (stale.length) {
    console.error(`rust/catalogs/emails is stale; run \`pnpm rust:emails\`:\n  ${stale.join('\n  ')}`);
    process.exit(1);
  }
  console.log('rust/catalogs/emails is current.');
}

main().catch((err: unknown) => {
  console.error(err);
  process.exit(1);
});
