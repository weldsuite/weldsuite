/**
 * The documents WeldDocs' start strip can begin with. Each is built from the
 * `welddocs.templates` translations as a new document's first content; its
 * look lives in the named styles, so what is typed after it looks the same.
 */

import { DocModel, applyOp, fromHtml, type DocSnapshot, type NamedStyle } from '@weldsuite/docs-engine';
import type { useI18n } from '@/lib/i18n/provider';
import { filledDocument } from './store/doc-store';

type Strings = ReturnType<typeof useI18n>['t']['welddocs']['templates'];

const INK = '#1f2937';
const MUTED = '#6b7280';
const LINE = '#d1d5db';
const SHADE = '#f3f4f6';

/** Between the margins of an A4 page, in points: what the columns of a table add up to. */
const TEXT_WIDTH = 451;

// ---------------------------------------------------------------- building blocks

const esc = (text: string) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const lines = (text: string) => text.split('\n').filter(Boolean);

const title = (text: string) => `<p class="title">${esc(text)}</p>`;
const subtitle = (...parts: string[]) => `<p class="subtitle">${parts.map(esc).join(' · ')}</p>`;
const h1 = (text: string) => `<h1>${esc(text)}</h1>`;
const p = (text: string, css = '') => `<p style="${css}">${esc(text)}</p>`;
/** Lines that belong together (an address), without space between them. */
const block = (text: string, css = '') => `<p style="${css}">${lines(text).map(esc).join('<br>')}</p>`;
const items = (text: string) => lines(text).map((line) => `<li>${esc(line)}</li>`).join('');
const bullets = (text: string) => `<ul>${items(text)}</ul>`;
const numbers = (text: string) => `<ol>${items(text)}</ol>`;
const check = (line: string) => `<li data-checked="false">${esc(line)}</li>`;
const checks = (text: string) => `<ul data-weld-list="check">${lines(text).map(check).join('')}</ul>`;
const bold = (text: string) => `<p><b>${esc(text)}</b></p>`;
/** Room to go on typing after a table that ends the document. */
const afterTable = '<p></p>';
const right = (text: string) => `<p style="text-align:right">${esc(text)}</p>`;
const rightBold = (text: string) => `<p style="text-align:right"><b>${esc(text)}</b></p>`;

interface Cell {
  html: string;
  background?: string;
}
type CellInput = string | Cell;

/** A table; `widths` are shares of the text's width, and a string cell is HTML. */
function table(widths: number[], rows: CellInput[][]): string {
  const total = widths.reduce((sum, w) => sum + w, 0);
  const row = (cells: CellInput[]) => {
    const content = cells
      .map((input, i) => {
        const cell = typeof input === 'string' ? { html: input } : input;
        const background = cell.background ? `background-color:${cell.background};` : '';
        return `<td style="width:${((widths[i]! / total) * TEXT_WIDTH).toFixed(2)}pt;${background}">${cell.html || '<p></p>'}</td>`;
      })
      .join('');
    return `<tr>${content}</tr>`;
  };
  return `<table>${rows.map(row).join('')}</table>`;
}

const head = (text: string): Cell => ({ html: bold(text), background: SHADE });
const headRight = (text: string): Cell => ({ html: rightBold(text), background: SHADE });
/** A block of colour across the page: a table of one cell, which has no border. */
const panel = (background: string, html: string) => table([1], [[{ html, background }]]);

// ---------------------------------------------------------------- the templates

export interface DocTemplate {
  id: Exclude<keyof Strings, 'shared'>;
  /** The colour of its headings. */
  accent: string;
  /** Its content as HTML; `date` is today, written as this person writes dates. */
  body: (strings: Strings, date: string) => string;
}

export const TEMPLATES: readonly DocTemplate[] = [
  {
    id: 'meetingNotes',
    accent: '#1d4ed8',
    body: ({ meetingNotes: s, shared }, date) =>
      title(s.subject) +
      table([1, 3], [
        [head(shared.date), p(date)],
        [head(s.attendees), p(s.attendeesHint)],
      ]) +
      h1(s.agenda) + numbers(s.agendaItems) +
      h1(s.notes) + bullets(s.notesItems) +
      h1(s.decisions) + bullets(s.decisionsItems) +
      h1(s.actions) +
      table([3, 1.2, 1.2], [
        [head(s.action), head(shared.owner), head(shared.due)],
        ['', '', ''],
        ['', '', ''],
        ['', '', ''],
      ]) +
      afterTable,
  },
  {
    id: 'projectPlan',
    accent: '#0f766e',
    body: ({ projectPlan: s, shared }, date) =>
      title(s.title) + subtitle(s.name, date) +
      h1(s.goal) + p(s.goalText) +
      h1(s.scope) +
      table([1, 1], [
        [head(s.inScope), head(s.outOfScope)],
        [bullets(s.inScopeItems), bullets(s.outOfScopeItems)],
      ]) +
      h1(s.timeline) +
      table([2, 1, 1], [
        [head(s.milestone), head(shared.date), head(shared.status)],
        ...lines(s.milestones).map((milestone) => [p(milestone), '', p(shared.notStarted)]),
      ]) +
      h1(s.team) +
      table([1, 1], [[head(s.role), head(shared.name)], ...lines(s.roles).map((role) => [p(role), ''])]) +
      h1(s.risks) + bullets(s.risksItems),
  },
  {
    id: 'proposal',
    accent: '#4338ca',
    body: ({ proposal: s, shared }, date) =>
      panel(
        '#4338ca',
        `<p style="margin-top:14pt;margin-left:8pt;font-size:24pt;color:#ffffff"><b>${esc(s.name)}</b></p>` +
          `<p style="margin-left:8pt;font-size:13pt;color:#ffffff">${esc(s.client)}</p>` +
          `<p style="margin-top:18pt;margin-bottom:12pt;margin-left:8pt;color:#ffffff">${esc(s.company)} · ${esc(date)}</p>`,
      ) +
      h1(s.summary) + p(s.summaryText) +
      h1(s.approach) + numbers(s.approachItems) +
      h1(s.investment) +
      table([3, 1], [
        [head(s.item), headRight(s.amount)],
        ...lines(s.items).map((item) => [p(item), right(s.price)]),
        [bold(s.total), rightBold(s.price)],
      ]) +
      h1(s.terms) + p(s.termsText) +
      h1(s.agreement) + p(s.agreementText, 'margin-bottom:8pt') +
      table([1, 3], [
        [head(shared.name), ''],
        [head(shared.date), ''],
        [head(s.signature), '<p><br></p><p><br></p>'],
      ]) +
      afterTable,
  },
  {
    id: 'letter',
    accent: INK,
    body: ({ letter: s }, date) =>
      block(s.sender, 'text-align:right;margin-bottom:28pt') +
      block(s.recipient, 'margin-bottom:28pt') +
      p(date, 'margin-bottom:18pt') +
      `<p style="margin-bottom:18pt"><b>${esc(s.subject)}</b></p>` +
      [s.greeting, s.opening, s.body, s.ending].map((text) => p(text, 'margin-bottom:12pt')).join('') +
      p(s.closing, 'margin-bottom:48pt') +
      p(s.signature),
  },
  {
    id: 'report',
    accent: '#b45309',
    body: ({ report: s }, date) =>
      `<p class="title" style="margin-top:48pt">${esc(s.title)}</p>` + subtitle(s.author, date) +
      panel('#fef3c7', `<p style="color:#b45309"><b>${esc(s.summary)}</b></p>` + p(s.summaryText)) +
      h1(s.background) + p(s.backgroundText) +
      h1(s.findings) + bullets(s.findingsItems) +
      h1(s.figures) +
      table([2, 1, 1], [
        [head(s.measure), headRight(s.thisPeriod), headRight(s.lastPeriod)],
        ...lines(s.measures).map((measure) => [p(measure), '', '']),
      ]) +
      h1(s.recommendations) + numbers(s.recommendationsItems),
  },
  {
    id: 'weeklyUpdate',
    accent: '#15803d',
    body: ({ weeklyUpdate: s, shared }, date) => {
      const [first = '', second = first] = lines(s.projectItems);
      return (
        title(s.name) + subtitle(s.team, date) +
        h1(s.projects) +
        table([2, 1.3, 2], [
          [head(s.project), head(shared.status), head(s.note)],
          [p(first), { html: p(s.onTrack), background: '#dcfce7' }, ''],
          [p(second), { html: p(s.atRisk), background: '#fef3c7' }, ''],
        ]) +
        h1(s.done) + bullets(s.doneItems) +
        h1(s.next) + checks(s.nextItems) +
        h1(s.attention) + bullets(s.attentionItems)
      );
    },
  },
  {
    id: 'jobDescription',
    accent: '#be185d',
    body: ({ jobDescription: s }) =>
      title(s.title) + subtitle(s.details) +
      h1(s.about) + p(s.aboutText) +
      h1(s.tasks) + bullets(s.tasksItems) +
      h1(s.bring) + bullets(s.bringItems) +
      h1(s.offer) + bullets(s.offerItems) +
      h1(s.apply) + p(s.applyText),
  },
  {
    id: 'stepByStepGuide',
    accent: '#0369a1',
    body: ({ stepByStepGuide: s }) =>
      title(s.title) + subtitle(s.audience) +
      h1(s.purpose) + p(s.purposeText) +
      h1(s.need) + checks(s.needItems) +
      h1(s.steps) + numbers(s.stepsItems) +
      p('', 'margin-bottom:4pt') +
      panel('#e0f2fe', `<p style="color:#0369a1"><b>${esc(s.tip)}</b></p>` + p(s.tipText)) +
      h1(s.help) + p(s.helpText),
  },
];

/** The document's own versions of the built-in styles, so a heading added later matches the template's. */
function patchedStyles(styles: ReadonlyMap<string, NamedStyle>, accent: string): Record<string, NamedStyle> {
  const change = (id: string, text: NamedStyle['text'], para: NamedStyle['para']): NamedStyle => {
    const style = styles.get(id)!;
    return { ...style, text: { ...style.text, ...text }, para: { ...style.para, ...para } };
  };
  return {
    normal: change('normal', { color: INK }, { lineHeight: 1.3 }),
    title: change('title', { size: 24, bold: true }, { spaceAfter: 6 }),
    subtitle: change('subtitle', { size: 12, color: MUTED }, { spaceAfter: 14 }),
    heading1: change('heading1', { size: 14, bold: true, color: accent }, { spaceBefore: 18, spaceAfter: 5 }),
    heading2: change('heading2', { size: 12, bold: true }, { spaceBefore: 12, spaceAfter: 4 }),
  };
}

/** A new document's content from a template, in the current language. */
export function templateSnapshot(strings: Strings, template: DocTemplate, date: string): DocSnapshot {
  const doc = DocModel.create();
  applyOp(doc, { type: 'patchStyles', set: patchedStyles(doc.styles, template.accent) });
  const fragment = fromHtml(template.body(strings, date), { styles: doc.styles });
  for (const data of Object.values(fragment.content.tables ?? {})) {
    const isPanel = data.rows.length === 1 && data.cols.length === 1;
    data.props = isPanel ? { border: { width: 0, color: LINE }, padding: 10 } : { border: { width: 0.75, color: LINE }, padding: 6 };
  }
  return filledDocument(doc, fragment);
}
