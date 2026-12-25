import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { downloadFile } from './drive-file-card';

vi.mock('@/lib/auth', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/auth')>()),
  getAuthToken: async () => 'jwt',
}));

const url = 'https://app.test/api/storage/private/workspaces/ws_1/drive/film.mp4';
const film = { id: 'file_1', name: 'My film.mp4', source: 'drive', url };
const fetchMock = vi.fn<(input: string, init?: RequestInit) => Promise<Response>>();
let clicked: string[];

describe('downloadFile', () => {
  beforeEach(() => {
    clicked = [];
    fetchMock.mockReset();
    vi.stubGlobal('fetch', fetchMock);
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function click(this: HTMLAnchorElement) {
      clicked.push(this.href);
    });
    URL.createObjectURL = vi.fn(() => 'blob:x');
    URL.revokeObjectURL = vi.fn();
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('lets the browser save a large file itself, through a signed link', async () => {
    fetchMock.mockResolvedValue(Response.json({ data: { [url]: { url: `${url}?exp=1&sig=s`, expiresAt: 1 } } }));
    await downloadFile({ ...film, fileSize: 2 * 1024 ** 3 });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0][0]).toContain('/api/storage/sign');
    expect(clicked).toEqual([`${url}?exp=1&sig=s&download=1&name=My+film.mp4`]);
  });

  it('reads a small file through its own route', async () => {
    fetchMock.mockResolvedValue(new Response('abc'));
    await downloadFile({ ...film, fileSize: 3 });
    expect(fetchMock.mock.calls[0][0]).toContain('/api/files/file_1/content?download=1');
    expect(clicked).toEqual(['blob:x']);
  });

  it('falls back to the route when no link can be signed', async () => {
    fetchMock.mockResolvedValueOnce(new Response('', { status: 503 })).mockResolvedValueOnce(new Response('abc'));
    await downloadFile({ ...film, fileSize: 2 * 1024 ** 3 });
    expect(clicked).toEqual(['blob:x']);
  });
});
