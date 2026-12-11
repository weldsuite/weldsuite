/**
 * WeldDrive's public links: the visitor client (no session, no cookies), the
 * member routes on the files and drive clients, and the input schemas.
 */

import { describe, expect, it, vi } from 'vitest';
import { saveDrivePublicLinkSchema, updateDriveSettingsSchema } from '../schemas/drive-links';
import type { ClientApi } from '../types';
import { createDriveApi } from './drive';
import { createDrivePublicLinkApi, DrivePublicLinkError } from './drive-public-links';
import { createFilesApi } from './files';

function respond(status: number, body: unknown) {
  return new Response(body === undefined ? 'not json' : JSON.stringify(body), { status });
}

function visitor(status: number, body: unknown) {
  const fetch = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => respond(status, body));
  return { fetch, api: createDrivePublicLinkApi({ baseUrl: 'https://api.example.test//', fetch }) };
}

describe('createDrivePublicLinkApi', () => {
  it('reads a link without cookies, a referrer or the cache', async () => {
    const view = { needsPassword: false, allowDownload: true, expiresAt: null, file: null };
    const { fetch, api } = visitor(200, { data: view });

    await expect(api.get('dlk_1.mac/x', 'acc')).resolves.toEqual(view);

    const [url, init] = fetch.mock.calls[0];
    expect(url).toBe('https://api.example.test/public/drive/links/dlk_1.mac%2Fx?access=acc');
    expect(init).toMatchObject({ method: 'GET', credentials: 'omit', cache: 'no-store', referrerPolicy: 'no-referrer' });
    expect(init?.body).toBeUndefined();
    expect(init?.headers).toBeUndefined();
  });

  it('leaves the query off without an access token', async () => {
    const { fetch, api } = visitor(200, { data: {} });
    await api.get('dlk_1.mac');
    expect(fetch.mock.calls[0][0]).toBe('https://api.example.test/public/drive/links/dlk_1.mac');
  });

  it('trades the password for an access token', async () => {
    const { fetch, api } = visitor(200, { data: { accessToken: 'acc', expiresAt: '2026-12-12T00:00:00Z' } });

    await expect(api.unlock('dlk_1.mac', 'secret1')).resolves.toEqual({
      accessToken: 'acc',
      expiresAt: '2026-12-12T00:00:00Z',
    });

    const [url, init] = fetch.mock.calls[0];
    expect(url).toBe('https://api.example.test/public/drive/links/dlk_1.mac/unlock');
    expect(init).toMatchObject({ method: 'POST', headers: { 'Content-Type': 'application/json' } });
    expect(JSON.parse(String(init?.body))).toEqual({ password: 'secret1' });
  });

  it('builds the preview and download addresses', () => {
    const { api } = visitor(200, {});
    const base = 'https://api.example.test/public/drive/links/dlk_1.mac/content';
    expect(api.contentUrl('dlk_1.mac')).toBe(base);
    expect(api.contentUrl('dlk_1.mac', 'acc')).toBe(`${base}?access=acc`);
    expect(api.contentUrl('dlk_1.mac', null, true)).toBe(`${base}?download=1`);
    expect(api.contentUrl('dlk_1.mac', 'acc', true)).toBe(`${base}?download=1&access=acc`);
  });

  it('turns an error answer into a DrivePublicLinkError', async () => {
    const { api } = visitor(401, { error: { code: 'WRONG_PASSWORD', message: 'Wrong password' } });

    const error = await api.unlock('dlk_1.mac', 'nope').catch((e: unknown) => e);

    expect(error).toBeInstanceOf(DrivePublicLinkError);
    const failure = error as DrivePublicLinkError;
    expect(failure.message).toBe('Wrong password');
    expect(failure.status).toBe(401);
    expect(failure.code).toBe('WRONG_PASSWORD');
    expect(failure.isWrongPassword).toBe(true);
    expect(failure.isNotFound).toBe(false);
  });

  it('reports a status when the answer has no error body', async () => {
    const { api } = visitor(502, undefined);

    const error = (await api.get('dlk_1.mac').catch((e: unknown) => e)) as DrivePublicLinkError;

    expect(error.message).toBe('Request failed with status 502');
    expect(error.code).toBeNull();
  });

  it('uses the global fetch when none is given', async () => {
    const fetch = vi.fn(async () => respond(200, { data: { ok: true } }));
    vi.stubGlobal('fetch', fetch);
    try {
      await createDrivePublicLinkApi({ baseUrl: 'https://api.example.test' }).get('dlk_1.mac');
      expect(fetch).toHaveBeenCalledOnce();
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe('DrivePublicLinkError', () => {
  it('names each case the visitor page shows', () => {
    expect(new DrivePublicLinkError('x', 404, 'NOT_FOUND').isNotFound).toBe(true);
    expect(new DrivePublicLinkError('x', 410, null).isExpired).toBe(true);
    expect(new DrivePublicLinkError('x', 400, 'LINK_EXPIRED').isExpired).toBe(true);
    expect(new DrivePublicLinkError('x', 429, null).isRateLimited).toBe(true);
    const plain = new DrivePublicLinkError('x', 500, null);
    expect([plain.isNotFound, plain.isExpired, plain.isWrongPassword, plain.isRateLimited]).toEqual([
      false,
      false,
      false,
      false,
    ]);
    expect(plain.name).toBe('DrivePublicLinkError');
  });
});

describe('member routes', () => {
  function fakeApi() {
    const calls: Array<[string, string, unknown?]> = [];
    const record =
      (method: string) =>
      async <T>(path: string, data?: unknown): Promise<T> => {
        calls.push(data === undefined ? [method, path] : [method, path, data]);
        return { data: {} } as T;
      };
    const api: ClientApi = {
      get: record('GET'),
      post: record('POST'),
      put: record('PUT'),
      patch: record('PATCH'),
      delete: record('DELETE'),
    };
    return { api, calls };
  }

  it('reads, saves and removes a file’s public link', async () => {
    const { api, calls } = fakeApi();
    const files = createFilesApi(api);

    await files.publicLink('fil_1');
    await files.savePublicLink('fil_1', { allowDownload: false });
    await files.deletePublicLink('fil_1');

    expect(calls).toEqual([
      ['GET', '/files/fil_1/public-link'],
      ['PUT', '/files/fil_1/public-link', { allowDownload: false }],
      ['DELETE', '/files/fil_1/public-link'],
    ]);
  });

  it('reads and changes the WeldDrive settings', async () => {
    const { api, calls } = fakeApi();
    const drive = createDriveApi(api);

    await drive.settings();
    await drive.updateSettings({ allowPublicLinks: false });

    expect(calls).toEqual([
      ['GET', '/drive/settings'],
      ['PUT', '/drive/settings', { allowPublicLinks: false }],
    ]);
  });
});

describe('schemas', () => {
  it('takes a password of 6 to 128 characters, or null to remove it', () => {
    expect(saveDrivePublicLinkSchema.safeParse({ password: 'secret' }).success).toBe(true);
    expect(saveDrivePublicLinkSchema.safeParse({ password: null }).success).toBe(true);
    expect(saveDrivePublicLinkSchema.safeParse({ password: 'short' }).success).toBe(false);
    expect(saveDrivePublicLinkSchema.safeParse({ password: 'x'.repeat(129) }).success).toBe(false);
  });

  it('takes an expiry with an offset, or null to keep the link', () => {
    expect(saveDrivePublicLinkSchema.safeParse({ expiresAt: '2026-12-31T23:59:59+01:00' }).success).toBe(true);
    expect(saveDrivePublicLinkSchema.safeParse({ expiresAt: null }).success).toBe(true);
    expect(saveDrivePublicLinkSchema.safeParse({ expiresAt: 'next week' }).success).toBe(false);
  });

  it('takes the settings switch', () => {
    expect(updateDriveSettingsSchema.parse({ allowPublicLinks: false })).toEqual({ allowPublicLinks: false });
    expect(updateDriveSettingsSchema.safeParse({ allowPublicLinks: 'no' }).success).toBe(false);
  });
});
