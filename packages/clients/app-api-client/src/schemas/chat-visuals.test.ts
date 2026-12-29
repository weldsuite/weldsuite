import { describe, expect, it } from 'vitest';
import {
  CHAT_VISUAL_LIMITS,
  cellRefFromHref,
  dropCellLinks,
  encodeCellLinks,
  encodeVisualMarker,
  extractVisuals,
  parseChatVisual,
  replyToPlainText,
  showChartInputSchema,
  shownWork,
  splitReplyParts,
  visualFileName,
  visualFromToolCall,
  visualToCsv,
  visualToRows,
  uniqueKeys,
  visualToPlainText,
  visualTitle,
  visualSummaryLine,
  readVisualsMetadata,
  formatVisualNumber,
  formatVisualValue,
  formatVisualChange,
  compareVisualCells,
  type ChatVisual,
} from './chat-visuals';
import { encodeQuestionMarker } from './weldagent-questions';
import { recordPagePath } from './record-links';

const chart: ChatVisual = {
  type: 'chart',
  kind: 'bar',
  title: 'Open tickets per status',
  labels: ['Open', 'Pending', 'Solved'],
  series: [{ name: 'Tickets', values: [12, 4, 30] }],
};

const table: ChatVisual = {
  type: 'table',
  title: 'Top deals',
  columns: [{ label: 'Deal' }, { label: 'Amount', format: { style: 'currency', currency: 'EUR' } }],
  rows: [
    ['Acme, renewal', 12000],
    ['Globex "big" deal', 8000.5],
  ],
};

describe('chatVisualSchema', () => {
  it('accepts each visual type', () => {
    expect(parseChatVisual(chart)).toEqual(chart);
    expect(parseChatVisual(table)).toEqual(table);
    expect(
      parseChatVisual({ type: 'stats', items: [{ label: 'Revenue', value: 1200, change: 12.5, positiveIsGood: true }] }),
    ).not.toBeNull();
    expect(
      parseChatVisual({
        type: 'records',
        items: [{ entityType: 'task', id: 'tsk_1', label: 'Ship it', status: 'Open' }],
      }),
    ).not.toBeNull();
  });

  it('rejects a series with the wrong number of values', () => {
    const bad = { ...chart, series: [{ name: 'Tickets', values: [1, 2] }] };
    expect(parseChatVisual(bad)).toBeNull();
    expect(showChartInputSchema.safeParse({ ...bad, type: undefined }).success).toBe(false);
  });

  it('rejects a row with the wrong number of cells', () => {
    expect(parseChatVisual({ ...table, rows: [['only one']] })).toBeNull();
  });

  it('enforces the size limits', () => {
    const labels = Array.from({ length: CHAT_VISUAL_LIMITS.chartPoints + 1 }, (_, i) => `L${i}`);
    expect(parseChatVisual({ ...chart, labels, series: [{ name: 'x', values: labels.map(() => 1) }] })).toBeNull();
    expect(
      parseChatVisual({
        type: 'records',
        items: [{ entityType: 'not_a_type', id: '1', label: 'x' }],
      }),
    ).toBeNull();
  });

  it('never accepts colours or markup', () => {
    const parsed = parseChatVisual({ ...chart, color: '#f00', html: '<b>x</b>' });
    expect(parsed).not.toHaveProperty('color');
    expect(parsed).not.toHaveProperty('html');
  });
});

describe('visualFromToolCall', () => {
  it('maps a show_* call to its visual', () => {
    const { type: _type, ...args } = chart;
    expect(visualFromToolCall('show_chart', args)).toEqual(chart);
  });

  it('returns null for other tools and bad args', () => {
    expect(visualFromToolCall('ask_user', {})).toBeNull();
    expect(visualFromToolCall('show_chart', { title: 'x' })).toBeNull();
    expect(visualFromToolCall('show_chart', null)).toBeNull();
  });
});

describe('splitReplyParts', () => {
  it('keeps visuals where the reply placed them', () => {
    const raw = `Here is the breakdown.\n\n${encodeVisualMarker(chart)}\n\nMost are solved.`;
    expect(splitReplyParts(raw).parts).toEqual([
      { kind: 'text', text: 'Here is the breakdown.' },
      { kind: 'visual', visual: chart },
      { kind: 'text', text: 'Most are solved.' },
    ]);
  });

  it('shows a visual still streaming in as pending', () => {
    const marker = encodeVisualMarker(chart);
    const raw = `Look:\n\n${marker.slice(0, 30)}`;
    expect(splitReplyParts(raw).parts).toEqual([{ kind: 'text', text: 'Look:' }, { kind: 'pending-visual' }]);
    expect(splitReplyParts('Look:\u001e').parts).toEqual([{ kind: 'text', text: 'Look:' }]);
  });

  it('lifts out questions too', () => {
    const question = { question: 'Which period?', options: [{ label: 'Month' }, { label: 'Year' }] };
    const raw = `Sure.${encodeQuestionMarker(question)}`;
    const split = splitReplyParts(raw);
    expect(split.parts).toEqual([{ kind: 'text', text: 'Sure.' }]);
    expect(split.questions).toEqual([question]);
  });

  it('drops a malformed marker', () => {
    expect(splitReplyParts('a\u001evisual:{nope\u001eb').parts).toEqual([
      { kind: 'text', text: 'a' },
      { kind: 'text', text: 'b' },
    ]);
  });
});

describe('replyToPlainText', () => {
  const raw = `Here.\n\n${encodeVisualMarker(chart)}`;

  it('names each visual on one line', () => {
    expect(replyToPlainText(raw)).toBe('Here.\n\n[Chart: Open tickets per status]');
  });

  it('includes the data for the model history', () => {
    expect(replyToPlainText(raw, { detail: 'data' })).toBe(
      'Here.\n\n[Chart: Open tickets per status — shown to the user: Tickets: Open 12, Pending 4, Solved 30]',
    );
  });

  it('leaves a reply without markers alone', () => {
    expect(replyToPlainText('  plain  ')).toBe('  plain  ');
  });
});

describe('extractVisuals', () => {
  it('splits the text from the visuals', () => {
    expect(extractVisuals(`One.\n\n${encodeVisualMarker(chart)}\n\nTwo.${encodeVisualMarker(table)}`)).toEqual({
      text: 'One.\n\nTwo.',
      visuals: [chart, table],
    });
  });
});

describe('visualToCsv', () => {
  it('writes a chart with one column per series', () => {
    expect(visualToCsv(chart)).toBe('Label,Tickets\r\nOpen,12\r\nPending,4\r\nSolved,30');
  });

  it('quotes cells that need it', () => {
    expect(visualToCsv(table)).toBe('Deal,Amount\r\n"Acme, renewal",12000\r\n"Globex ""big"" deal",8000.5');
  });

  it('defuses text a spreadsheet would run as a formula, and leaves numbers alone', () => {
    const risky: ChatVisual = {
      type: 'table',
      columns: [{ label: 'Subject' }, { label: 'Delta' }],
      rows: [
        ['=HYPERLINK("https://evil.example","Open")', -3],
        ['+cmd|calc', 0],
        ['@SUM(A1)', 1],
        ['-dash', 2],
        ['\tTabbed', 3],
        ['\rReturn', 4],
      ],
    };
    expect(visualToCsv(risky).split('\r\n').slice(1)).toEqual([
      `"'=HYPERLINK(""https://evil.example"",""Open"")",-3`,
      `'+cmd|calc,0`,
      `'@SUM(A1),1`,
      `'-dash,2`,
      `'\tTabbed,3`,
      `"'\rReturn",4`,
    ]);
  });

  it('takes translated headers', () => {
    expect(visualToCsv(chart, { label: 'Label NL' }).split('\r\n')[0]).toBe('Label NL,Tickets');
  });
});

describe('visualFileName', () => {
  it('slugs the title', () => {
    expect(visualFileName(chart, 'csv')).toBe('open-tickets-per-status.csv');
  });
});

describe('recordPagePath', () => {
  it('links records that have a page', () => {
    expect(recordPagePath('task', 'tsk_1')).toBe('/weldflow/task/tsk_1');
    expect(recordPagePath('lead', 'led_1')).toBeNull();
  });

  it.each([
    ['article', '/welddesk/help-center/articles/a1'],
    ['invoice', '/weldbooks/invoices/a1'],
    ['bill', '/weldbooks/bills/a1'],
    ['project', '/weldflow/project/a1'],
    ['domain', '/weldhost/domains/a1'],
    ['sheet', '/weldsheets/a1'],
    ['board', '/weldboard/a1'],
  ])('links a %s', (type, path) => {
    expect(recordPagePath(type, 'a1')).toBe(path);
  });

  it('encodes the id', () => {
    expect(recordPagePath('task', 'a/b')).toBe('/weldflow/task/a%2Fb');
  });
});

describe('formatting', () => {
  it('writes numbers the way the spec asks, in the locale', () => {
    expect(formatVisualNumber(1234.5, undefined, 'en')).toBe('1,234.5');
    expect(formatVisualNumber(1234.5, { style: 'number', decimals: 0 }, 'en')).toBe('1,235');
    expect(formatVisualNumber(48210, { style: 'currency', currency: 'EUR' }, 'nl')).toContain('48.210');
    expect(formatVisualNumber(48210, { style: 'currency', currency: 'EUR' }, 'en', { compact: true })).toBe('€48.2K');
    expect(formatVisualNumber(12.5, { style: 'percent' }, 'en')).toBe('12.5%');
    expect(formatVisualNumber(1_200_000, { style: 'compact' }, 'en')).toBe('1.2M');
    expect(formatVisualNumber(1200, undefined, 'en', { compact: true })).toBe('1.2K');
    // A currency without a code is a plain number.
    expect(formatVisualNumber(10, { style: 'currency' }, 'en')).toBe('10');
  });

  it('survives a currency code Intl rejects', () => {
    expect(formatVisualNumber(5, { style: 'currency', currency: 'ZZ' as never }, 'en')).toContain('5');
  });

  it('writes cells and changes', () => {
    expect(formatVisualValue(null, undefined, 'en')).toBe('');
    expect(formatVisualValue(undefined, undefined, 'en')).toBe('');
    expect(formatVisualValue('text', undefined, 'en')).toBe('text');
    expect(formatVisualValue(true, undefined, 'en')).toBe('✓');
    expect(formatVisualValue(false, undefined, 'en')).toBe('–');
    expect(formatVisualValue(3, { style: 'percent' }, 'en')).toBe('3%');
    expect(formatVisualChange(12.5, 'en')).toBe('+12.5%');
    expect(formatVisualChange(-3, 'en')).toBe('-3%');
    expect(formatVisualChange(0, 'en')).toBe('0%');
  });

  it('orders cells: numbers by value, text by locale, empty last', () => {
    expect(compareVisualCells(2, 10, 'en')).toBeLessThan(0);
    expect(compareVisualCells('item 2', 'item 10', 'en')).toBeLessThan(0);
    expect(compareVisualCells(null, 1, 'en')).toBeGreaterThan(0);
    expect(compareVisualCells('', 'a', 'en')).toBeGreaterThan(0);
    expect(compareVisualCells(null, undefined, 'en')).toBe(0);
  });
});

describe('titles, plain text and rows of every type', () => {
  const stats: ChatVisual = { type: 'stats', items: [{ label: 'Revenue', value: 10 }, { label: 'Churn', value: 2 }] };
  const records: ChatVisual = {
    type: 'records',
    items: [
      {
        entityType: 'task',
        id: 'tsk_1',
        label: 'Ship it',
        status: 'Open',
        subtitle: 'Ops',
        fields: [{ label: 'Due', value: 'Friday' }],
      },
    ],
  };
  const untitledTable: ChatVisual = { type: 'table', columns: [{ label: 'Deal' }, { label: 'Stage' }], rows: [['A', null]] };

  it('names an untitled visual by its labels', () => {
    expect(visualTitle(stats)).toBe('Revenue, Churn');
    expect(visualTitle(untitledTable)).toBe('Deal, Stage');
    expect(visualTitle(records)).toBe('Ship it');
    expect(visualSummaryLine(stats)).toBe('[Figures: Revenue, Churn]');
    expect(visualToPlainText(stats)).toBe('[Figures: Revenue, Churn]');
  });

  it('gives the model the data of each kind of visual', () => {
    const withChange: ChatVisual = { type: 'stats', items: [{ label: 'Revenue', value: 10, change: 5 }] };
    expect(replyToPlainText(encodeVisualMarker(withChange), { detail: 'data' })).toBe(
      '[Figures: Revenue — shown to the user: Revenue 10 (+5%)]',
    );
    expect(replyToPlainText(encodeVisualMarker(untitledTable), { detail: 'data' })).toBe(
      '[Table: Deal, Stage — shown to the user: Deal | Stage\nA | ]',
    );
    expect(replyToPlainText(encodeVisualMarker(records), { detail: 'data' })).toBe(
      '[Records: Ship it — shown to the user: task tsk_1 "Ship it" (Open)]',
    );
  });

  it('cuts very long data short', () => {
    const labels = Array.from({ length: 200 }, (_, i) => `Label number ${i}`);
    const long: ChatVisual = {
      type: 'chart',
      kind: 'line',
      title: 'Long',
      labels,
      series: [{ name: 'x', values: labels.map(() => 123456) }],
    };
    expect(visualToPlainText(long, { detail: 'data' }).endsWith('…]')).toBe(true);
  });

  it('writes questions back as text too', () => {
    const question = { question: 'Which period?', options: [{ label: 'Month' }, { label: 'Year' }] };
    expect(replyToPlainText(`Sure.${encodeQuestionMarker(question)}`)).toBe(
      'Sure.\n\n[Asked the user: Which period? Options: Month / Year]',
    );
  });

  it('gives every type its rows for CSV', () => {
    expect(visualToRows(stats)).toEqual([
      ['Label', 'Value', 'Change (%)'],
      ['Revenue', 10, null],
      ['Churn', 2, null],
    ]);
    expect(visualToRows(records)).toEqual([
      ['Label', 'Type', 'Status', 'Details', 'Id'],
      ['Ship it', 'task', 'Open', 'Ops · Due: Friday', 'tsk_1'],
    ]);
    expect(visualFileName({ ...stats, title: '!!!' }, 'csv')).toBe('stats.csv');
  });
});

describe('readVisualsMetadata', () => {
  it('reads the valid visuals of a WeldChat message', () => {
    expect(readVisualsMetadata({ visuals: [chart, { type: 'nope' }, table] })).toEqual([chart, table]);
  });

  it('reads nothing from other metadata', () => {
    expect(readVisualsMetadata(null)).toEqual([]);
    expect(readVisualsMetadata('x')).toEqual([]);
    expect(readVisualsMetadata({ visuals: 'x' })).toEqual([]);
    expect(readVisualsMetadata({ approvals: [] })).toEqual([]);
  });
});

describe('uniqueKeys', () => {
  it('keeps distinct labels and tells repeated ones apart', () => {
    const keys = uniqueKeys(['Open', 'Other', 'Other', 'Open', 'Other']);
    expect(keys[0]).toBe('Open');
    expect(keys[1]).toBe('Other');
    expect(new Set(keys).size).toBe(5);
  });
});

describe('the dedicated lists', () => {
  const tasks: ChatVisual = {
    type: 'tasks',
    items: [
      { id: 'tsk_1', number: 1042, title: 'Send the quote', status: 'todo', priority: 'urgent', dueDate: '2026-12-16', project: 'Sales' },
      { id: 'tsk_2', title: 'Book the venue' },
    ],
  };
  const events: ChatVisual = {
    type: 'events',
    items: [
      { id: 'evt_1', title: 'Weekly sync', start: '2026-12-17T10:30', end: '2026-12-17T11:00', location: 'WeldMeet', attendees: ['Sanne', 'Daan'] },
      { title: 'Office closed', start: '2026-12-25', allDay: true },
      { title: 'Call Acme', start: '2026-12-18T09:00' },
    ],
  };
  const tickets: ChatVisual = {
    type: 'tickets',
    items: [
      { id: 'tkt_1', number: 7, subject: 'Printer jammed', status: 'open', priority: 'high', customer: 'Acme BV', updatedAt: '2026-12-17T08:00' },
      { id: 'tkt_2', subject: 'Login fails' },
    ],
  };
  const emails: ChatVisual = {
    type: 'emails',
    items: [
      { from: 'Sanne Bakker', subject: 'Quote', receivedAt: '2026-12-17T09:12', unread: true, snippet: 'Can you send it?' },
      { from: 'Daan', subject: 'Lunch' },
    ],
  };
  const invoices: ChatVisual = {
    type: 'invoices',
    items: [
      { id: 'inv_1', number: 'INV-014', customer: 'Acme BV', amount: 1250, currency: 'EUR', dueDate: '2026-12-01', status: 'overdue' },
      { number: 'INV-015', amount: 80 },
    ],
  };
  const pipeline: ChatVisual = {
    type: 'pipeline',
    currency: 'EUR',
    stages: [
      { name: 'Proposal', count: 4, amount: 48000 },
      { name: 'Won', count: 2 },
    ],
  };
  const progress: ChatVisual = {
    type: 'progress',
    items: [
      { label: 'Website relaunch', done: 12, total: 40, detail: 'Due 19 Dec' },
      { label: 'Onboarding', done: 3, total: 3 },
    ],
  };
  const activity: ChatVisual = {
    type: 'activity',
    items: [
      { kind: 'call', at: '2026-12-16T14:00', title: 'Call with Sanne', by: 'Daniel', detail: 'Renewal agreed' },
      { kind: 'note', at: '2026-12-15T09:00', title: 'Sent the contract' },
    ],
  };
  const lists = [tasks, events, tickets, emails, invoices, pipeline, progress, activity];

  it('are specs the AI may send', () => {
    for (const visual of lists) expect(parseChatVisual(visual)).not.toBeNull();
  });

  it('name an untitled list by its rows', () => {
    expect(lists.map(visualTitle)).toEqual([
      'Send the quote, Book the venue',
      'Weekly sync, Office closed, Call Acme',
      'Printer jammed, Login fails',
      'Quote, Lunch',
      'INV-014, INV-015',
      'Proposal, Won',
      'Website relaunch, Onboarding',
      'Call with Sanne, Sent the contract',
    ]);
  });

  it('give the model the rows they showed', () => {
    const data = (visual: ChatVisual) => visualToPlainText(visual, { detail: 'data' }).split(' — shown to the user: ')[1];
    expect(data(tasks)).toBe('task tsk_1 #1042 "Send the quote" (todo, urgent, due 2026-12-16), task tsk_2 "Book the venue"]');
    expect(data(events)).toBe(
      'event evt_1 "Weekly sync" (2026-12-17T10:30 – 2026-12-17T11:00, WeldMeet), event "Office closed" (2026-12-25 all day), event "Call Acme" (2026-12-18T09:00)]',
    );
    expect(data(tickets)).toBe('ticket tkt_1 #7 "Printer jammed" (open, high, Acme BV), ticket tkt_2 "Login fails"]');
    expect(data(emails)).toBe('email from Sanne Bakker "Quote" (2026-12-17T09:12, unread), email from Daan "Lunch"]');
    expect(data(invoices)).toBe('invoice INV-014 "Acme BV" 1250 EUR (overdue, due 2026-12-01), invoice INV-015 80]');
    expect(data(pipeline)).toBe('Proposal 4 deals 48000 EUR, Won 2 deals]');
    expect(data({ ...pipeline, currency: undefined })).toBe('Proposal 4 deals 48000, Won 2 deals]');
    expect(data(progress)).toBe('Website relaunch 12/40 (Due 19 Dec), Onboarding 3/3]');
    expect(data(activity)).toBe('call 2026-12-16T14:00 "Call with Sanne" (Daniel), note 2026-12-15T09:00 "Sent the contract"]');
  });

  it('give every list its rows for CSV', () => {
    expect(visualToRows(tasks)).toEqual([
      ['Number', 'Label', 'Status', 'Priority', 'Due', 'Project', 'Id'],
      [1042, 'Send the quote', 'todo', 'urgent', '2026-12-16', 'Sales', 'tsk_1'],
      [null, 'Book the venue', null, null, null, null, 'tsk_2'],
    ]);
    expect(visualToRows(events)[1]).toEqual(['Weekly sync', '2026-12-17T10:30', '2026-12-17T11:00', 'WeldMeet', 'Sanne, Daan', 'evt_1']);
    expect(visualToRows(events)[2]).toEqual(['Office closed', '2026-12-25', null, null, null, null]);
    expect(visualToRows(tickets)[1]).toEqual([7, 'Printer jammed', 'open', 'high', 'Acme BV', '2026-12-17T08:00', 'tkt_1']);
    expect(visualToRows(emails)).toEqual([
      ['From', 'Subject', 'Received', 'Details'],
      ['Sanne Bakker', 'Quote', '2026-12-17T09:12', 'Can you send it?'],
      ['Daan', 'Lunch', null, null],
    ]);
    expect(visualToRows(invoices)[2]).toEqual(['INV-015', null, 80, null, null, null, null]);
    expect(visualToRows(pipeline)).toEqual([
      ['Stage', 'Deals', 'Amount', 'Currency'],
      ['Proposal', 4, 48000, 'EUR'],
      ['Won', 2, null, 'EUR'],
    ]);
    expect(visualToRows(progress)[2]).toEqual(['Onboarding', 3, 3, null]);
    expect(visualToRows(activity)).toEqual([
      ['When', 'Type', 'Label', 'By', 'Details'],
      ['2026-12-16T14:00', 'call', 'Call with Sanne', 'Daniel', 'Renewal agreed'],
      ['2026-12-15T09:00', 'note', 'Sent the contract', null, null],
    ]);
  });
});

describe('work an agent shows', () => {
  const work: ChatVisual = {
    type: 'work',
    kind: 'sheet',
    id: 'sht_1',
    title: 'Renewals',
    finding: 'Two renewals are at risk',
    points: [{ label: 'Nordic Foods pays 18% less', range: 'E3' }],
  };

  it('reads a cell from a link in an answer, with its tab', () => {
    expect(cellRefFromHref('#E3')).toEqual({ range: 'E3' });
    expect(cellRefFromHref('#Q1%20plan!B2:C9')).toEqual({ tab: 'Q1 plan', range: 'B2:C9' });
    for (const other of [undefined, '#pricing', 'https://weldsuite.eu/#E3', '#%E0%A4%A', '#!']) {
      expect(cellRefFromHref(other)).toBeNull();
    }
  });

  it('drops links to cells, and keeps every other link', () => {
    expect(dropCellLinks('Pays [18% less](#E3) than [last year](https://example.com).')).toBe(
      'Pays 18% less than [last year](https://example.com).',
    );
  });

  it('encodes a tab name with spaces, so the link is Markdown', () => {
    const once = encodeCellLinks('[total](#Q1 plan!B2)');
    expect(once).toBe('[total](#Q1%20plan!B2)');
    expect(encodeCellLinks(once)).toBe(once);
  });

  it('lists each piece of work once, with its latest finding', () => {
    const later: ChatVisual = { ...work, finding: 'One renewal is at risk' };
    const board: ChatVisual = { type: 'work', kind: 'board', id: 'sht_1' };
    expect(shownWork([work, chart, board, later])).toEqual([later, board]);
  });

  it('survives its marker and reads as text', () => {
    const reply = `${encodeVisualMarker(work)}Pays [18% less](#E3).`;
    expect(splitReplyParts(reply).parts[0]).toEqual({ kind: 'visual', visual: work });
    const text = replyToPlainText(reply);
    expect(text).toContain('[Spreadsheet: Renewals]');
    expect(text).toContain('Pays 18% less.');
  });

  it('refuses a change whose cells are no range', () => {
    const change = { type: 'work-change', changeId: 'c1', kind: 'sheet', id: 'sht_1', title: 'Renewals', range: 'E3' };
    expect(parseChatVisual(change)).not.toBeNull();
    expect(parseChatVisual({ ...change, range: 'the third row' })).toBeNull();
  });
});
