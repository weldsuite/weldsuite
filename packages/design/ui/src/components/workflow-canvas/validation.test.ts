import { describe, expect, it } from 'vitest';
import { getMissingRequiredFields, isStepConfigured } from './validation';

const labels = (type: string, config: Record<string, unknown> = {}) =>
  getMissingRequiredFields(type, config).map((field) => field.labelKey);

describe('steps that use a connected app', () => {
  it('are not ready until every field the server requires is filled in', () => {
    expect(labels('slack.post_message')).toEqual(['chatChannel', 'chatMessage']);
    expect(labels('github.create_issue')).toEqual(['githubRepository', 'title']);
    expect(labels('github.create_comment')).toEqual(['githubRepository', 'githubIssueNumber', 'mergeComment']);
    expect(labels('google_sheets.append_row', { columnMapping: {} })).toEqual(['spreadsheet', 'columnValues']);
    expect(labels('gmail.send_email')).toEqual(['to', 'subject', 'body']);
    expect(labels('google_calendar.create_event')).toEqual(['title', 'eventStart', 'eventEnd']);
  });

  it('are ready once those fields are filled in', () => {
    expect(isStepConfigured({ type: 'slack.post_message', config: { channel: 'C1', text: 'Hi' } })).toBe(true);
    expect(
      isStepConfigured({ type: 'google_sheets.append_row', config: { spreadsheetId: 's', columnMapping: { A: 'x' } } }),
    ).toBe(true);
  });

  it('accepts a row number or a complete lookup for a row to update', () => {
    const base = { spreadsheetId: 's', columnMapping: { A: 'x' } };
    expect(labels('google_sheets.update_row', base)).toEqual(['sheetRow']);
    expect(labels('google_sheets.update_row', { ...base, lookupColumn: 'A' })).toEqual(['sheetRow']);
    expect(labels('google_sheets.update_row', { ...base, rowNumber: 4 })).toEqual([]);
    expect(labels('google_sheets.update_row', { ...base, lookupColumn: 'A', lookupValue: 'x' })).toEqual([]);
  });
});
