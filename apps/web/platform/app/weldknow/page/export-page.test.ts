import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '@weldsuite/api-client';
import type { LiveSourceApi } from '@/components/live-blocks/sources';
import { exportFileName, pageHtml, pageMarkdown, type ExportContext } from './export-page';

const crmList = vi.fn();
const reportGet = vi.fn();
const run = vi.fn();
const context: ExportContext = {
  api: {
    liveBlocks: { crmList },
    weldpanel: { reports: { get: reportGet }, query: { run } },
    getClient: vi.fn(),
  } as unknown as LiveSourceApi,
  language: 'en',
  now: new Date(2026, 11, 27, 16, 0),
};

const live = (source: unknown, children: unknown[] = []) => ({
  type: 'live',
  props: { type: 'crmList', source: source ? JSON.stringify(source) : '' },
  children,
});
const LIST = { kind: 'crm_list', listId: 'lst_1' };

beforeEach(() => {
  vi.clearAllMocks();
  crmList.mockResolvedValue({
    data: {
      title: 'Key accounts',
      objectType: 'companies',
      columns: [{ key: 'name', label: null, type: 'text' }, { key: 'status', label: null, type: 'text' }],
      rows: [{ id: 'cmp_1', cells: ['Acme', 'active'] }, { id: 'cmp_2', cells: ['Glo|bex\nBV', null] }],
      totalCount: 9,
      hasMore: true,
    },
  });
});

describe('pageMarkdown', () => {
  it('writes a live block as a table under a dated link to its source', async () => {
    const markdown = await pageMarkdown('Accounts', [{ type: 'paragraph', content: 'Before' }, live(LIST)], context);
    expect(markdown).toContain('# Accounts');
    expect(markdown).toContain('Before');
    expect(markdown).toMatch(/\[Key accounts\]\(http:\/\/localhost(:\d+)?\/weldcrm\/lists\/lst_1\) · Snapshot of December 27, 2026/);
    expect(markdown).toContain('Showing the first 2 of 9');
    expect(markdown).toMatch(/\| Name\s+\| Status\s+\|\n\| -+\s*\| -+\s*\|\n\| Acme\s+\| active\s+\|/);
    expect(markdown).toContain(String.raw`Glo\|bex BV`);
  });

  it('writes no data the person exporting may not see, only the link', async () => {
    crmList.mockRejectedValue(new ApiError('Forbidden', 403));
    const markdown = await pageMarkdown('Accounts', [live(LIST)], context);
    expect(markdown).toContain('CRM list: no access when this was exported');
    expect(markdown).toContain('/weldcrm/lists/lst_1');
    expect(markdown).not.toContain('Key accounts');
  });

  it("writes a chart as its numbers", async () => {
    reportGet.mockResolvedValue({
      data: {
        id: 'rep_1', projectId: 'prj_1', kind: 'trends', name: 'Signups',
        spec: { kind: 'trends', series: [{ event: 'signup' }] },
      },
    });
    run.mockResolvedValue({
      data: { kind: 'trends', result: { series: [{ label: 'signup', breakdownValue: null, points: [{ bucket: '2026-12-01', value: 4 }] }] } },
    });
    const markdown = await pageMarkdown('Growth', [live({ kind: 'panel_chart', reportId: 'rep_1' })], context);
    expect(markdown).toContain('report=rep_1');
    expect(markdown).toMatch(/\| signup\s+\|\s+\| 2026-12-01\s+\| 4\s+\|/);
  });

  it('leaves out an unpicked live block but keeps what is nested under it', async () => {
    const markdown = await pageMarkdown('A', [live(null, [{ type: 'paragraph', content: 'Nested' }])], context);
    expect(markdown).toContain('Nested');
    expect(crmList).not.toHaveBeenCalled();
  });

  it('keeps embeds and bookmarks as links, and a callout as a quote', async () => {
    const markdown = await pageMarkdown(
      'A',
      [
        { type: 'embed', props: { url: 'https://example.com/video' } },
        { type: 'bookmark', props: { url: 'https://example.com/page' } },
        { type: 'callout', props: { icon: '💡' }, content: [{ type: 'text', text: 'Mind this', styles: {} }] },
        { type: 'tableOfContents' },
      ],
      context,
    );
    expect(markdown).toContain('https://example.com/video');
    expect(markdown).toContain('https://example.com/page');
    expect(markdown).toMatch(/> 💡\s+Mind this/);
  });
});

describe('pageHtml', () => {
  it('is a document of its own, with the title as text', async () => {
    const html = await pageHtml('<b>R&D</b>', [live(LIST)], context);
    expect(html).toContain('<h1>&lt;b&gt;R&amp;D&lt;/b&gt;</h1>');
    const page = new DOMParser().parseFromString(html, 'text/html');
    expect([...page.querySelectorAll('th')].map((th) => th.textContent)).toEqual(['Name', 'Status']);
    expect(page.querySelector('a')?.getAttribute('href')).toContain('/weldcrm/lists/lst_1');
  });
});

describe('exportFileName', () => {
  it('drops what a file system refuses', () => {
    expect(exportFileName('Q4: plan / "draft"', 'md')).toBe('Q4 plan draft.md');
    expect(exportFileName('??', 'md')).toBe('page.md');
  });
});
