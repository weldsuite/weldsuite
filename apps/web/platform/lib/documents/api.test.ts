import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/auth', () => ({ getAuthToken: async () => 'tok' }));
vi.mock('@/lib/api/public-env', () => ({ apiUrl: (path: string) => `https://api.example.test${path}` }));

import { fetchDocumentHtml, fetchSavedDocumentHtml } from './api';

const fetchMock = vi.fn<typeof fetch>();

/** The document row `GET /api/documents/:fileId` answers with, or null for none. */
function answerDocument(content: unknown[] | null, docx: { status: number } = { status: 404 }) {
  fetchMock.mockImplementation(async (input) => {
    const url = String(input);
    if (url.endsWith('/api/documents/fil_1')) {
      return new Response(JSON.stringify({ data: content === null ? null : { content } }), { status: 200 });
    }
    if (url.endsWith('/api/files/fil_1/content')) return new Response(null, { status: docx.status });
    throw new Error(`unexpected ${url}`);
  });
}

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => vi.unstubAllGlobals());

describe('fetchSavedDocumentHtml', () => {
  it('reads the HTML saved in the editor, as the signed-in caller', async () => {
    answerDocument([{ html: '<p>Typed in Drive</p>' }]);
    expect(await fetchSavedDocumentHtml('fil_1')).toBe('<p>Typed in Drive</p>');
    const init = fetchMock.mock.calls[0]?.[1];
    expect(init?.headers).toEqual({ Authorization: 'Bearer tok' });
  });

  it('turns a document still in BlockNote blocks into HTML', async () => {
    answerDocument([{ type: 'paragraph', content: [{ type: 'text', text: 'Old notes', styles: {} }] }]);
    expect(await fetchSavedDocumentHtml('fil_1')).toContain('Old notes');
  });

  it('reads saved content of no kind it knows as an empty document', async () => {
    answerDocument([{ unknown: true }]);
    expect(await fetchSavedDocumentHtml('fil_1')).toBe('');
  });

  it('has nothing while no text was saved, so the stored .docx is still the document', async () => {
    answerDocument(null);
    expect(await fetchSavedDocumentHtml('fil_1')).toBeNull();
    answerDocument([]);
    expect(await fetchSavedDocumentHtml('fil_1')).toBeNull();
  });

  it('fails when the document cannot be read', async () => {
    fetchMock.mockResolvedValue(new Response(null, { status: 403 }));
    await expect(fetchSavedDocumentHtml('fil_1')).rejects.toThrow('Failed to load document (403)');
  });
});

describe('fetchDocumentHtml', () => {
  it('opens the saved text without reading the .docx', async () => {
    answerDocument([{ html: '<p>Saved</p>' }]);
    expect(await fetchDocumentHtml('fil_1')).toBe('<p>Saved</p>');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('falls back to the stored .docx, and to nothing without one', async () => {
    answerDocument(null, { status: 404 });
    expect(await fetchDocumentHtml('fil_1')).toBe('');
    expect(fetchMock.mock.calls.map(([url]) => String(url))).toEqual([
      'https://api.example.test/api/documents/fil_1',
      'https://api.example.test/api/files/fil_1/content',
    ]);
  });
});
