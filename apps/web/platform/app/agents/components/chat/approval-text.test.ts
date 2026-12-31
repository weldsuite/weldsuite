import { describe, expect, it } from 'vitest';
import { approvalAction, approvalDetails } from './approval-text';

const write = { spreadsheetId: 'sht_1', range: 'B2', values: [['Jan', 1200], ['Feb', null]] };

describe('approvalAction', () => {
  it('names the action and what it is about', () => {
    expect(approvalAction('create_spreadsheet', { name: 'Costs', values: [['Month']] })).toBe('make a spreadsheet: “Costs”');
    expect(approvalAction('create_ticket', { subject: 'Printer' })).toBe('create a ticket: “Printer”');
  });

  it('tells two changes to a spreadsheet apart by their cells', () => {
    expect(approvalAction('write_spreadsheet_range', write)).toBe('change cells in a spreadsheet: B2:C3');
    expect(approvalAction('write_spreadsheet_range', { spreadsheetId: 'sht_1', values: [[1]] })).toBe('change cells in a spreadsheet: A1');
    expect(approvalAction('write_spreadsheet_range', { ...write, range: 'Sheet2!Z9' })).toBe('change cells in a spreadsheet: Z9:AA10');
  });

  it('names the spreadsheet when the chat showed it', () => {
    const items = [{ id: 'sht_1', title: 'Costs' }, { id: 'brd_1', title: 'Flow' }];
    expect(approvalAction('write_spreadsheet_range', write, items)).toBe('change cells in a spreadsheet: “Costs”, B2:C3');
    expect(approvalAction('add_to_board', { boardId: 'brd_1', content: {} }, items)).toBe('add to a whiteboard: “Flow”');
  });

  it('reads a tool it does not know by its name', () => {
    expect(approvalAction('claude_code:Bash', null)).toBe('claude code:bash');
  });
});

describe('approvalDetails', () => {
  it('reads empty cells as empty and leaves out what only the agent uses', () => {
    expect(approvalDetails({ spreadsheetId: 'sht_1', range: 'D1', values: [[null, null], [null, 5]], proposal: true })).toEqual([
      { key: 'range', label: 'Cells', value: 'D1:E2' },
      { key: 'values', label: 'Values', value: '—\n— · 5' },
    ]);
  });

  it('shows the words of what goes on a board', () => {
    const content = { items: [{ key: 'a', type: 'shape', text: 'Bill' }, { type: 'sticky', text: 'Payment' }], lines: [{ from: 'a', to: 'b' }] };
    expect(approvalDetails({ boardId: 'brd_1', content })).toEqual([{ key: 'content', label: 'Content', value: 'Bill\nPayment' }]);
  });

  it('leaves ids out and shows cells as rows', () => {
    expect(approvalDetails(write)).toEqual([
      { key: 'range', label: 'Cells', value: 'B2:C3' },
      { key: 'values', label: 'Values', value: 'Jan · 1200\nFeb · —' },
    ]);
  });
});
