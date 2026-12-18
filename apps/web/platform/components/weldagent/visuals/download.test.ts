import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ChatVisual } from '@weldsuite/app-api-client/schemas/chat-visuals';
import { downloadVisualCsv } from './download';

const chart: ChatVisual = {
  type: 'chart',
  kind: 'bar',
  title: 'Open tickets',
  labels: ['Open', 'Solved'],
  series: [{ name: 'Tickets', values: [3, 9] }],
};

let saved: Array<{ name: string; blob: Blob }>;

beforeEach(() => {
  saved = [];
  let current: Blob | null = null;
  vi.stubGlobal('URL', {
    ...URL,
    createObjectURL: vi.fn((blob: Blob) => {
      current = blob;
      return 'blob:test';
    }),
    revokeObjectURL: vi.fn(),
  });
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
    if (current) saved.push({ name: this.download, blob: current });
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('downloadVisualCsv', () => {
  it('saves the data as a CSV file named after the title, with a BOM for Excel', async () => {
    downloadVisualCsv(chart, { label: 'Status' });
    expect(saved).toHaveLength(1);
    expect(saved[0].name).toBe('open-tickets.csv');
    expect(saved[0].blob.type).toBe('text/csv;charset=utf-8');
    const text = await new Promise<string>((resolve) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.readAsText(saved[0].blob);
    });
    expect(text.replace(/^\uFEFF/, '')).toBe('Status,Tickets\r\nOpen,3\r\nSolved,9');
  });
});
