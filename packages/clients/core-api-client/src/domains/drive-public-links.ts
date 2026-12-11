/**
 * The page a WeldDrive public link opens: no session, no cookies. The token
 * in the link is the credential; the access token the password gives is the
 * second one.
 */

import type { DrivePublicLinkAccess, DrivePublicLinkView } from '../schemas/drive-links';

/** A failed call. A 404 covers unknown and turned-off links alike. */
export class DrivePublicLinkError extends Error {
  readonly status: number;
  readonly code: string | null;

  constructor(message: string, status: number, code: string | null) {
    super(message);
    this.name = 'DrivePublicLinkError';
    this.status = status;
    this.code = code;
  }

  get isNotFound(): boolean {
    return this.status === 404;
  }

  get isExpired(): boolean {
    return this.status === 410 || this.code === 'LINK_EXPIRED';
  }

  get isWrongPassword(): boolean {
    return this.code === 'WRONG_PASSWORD';
  }

  get isRateLimited(): boolean {
    return this.status === 429;
  }
}

export interface DrivePublicLinkOptions {
  /** Origin that serves `/public/drive` (the install's own API host), without a trailing slash. */
  baseUrl: string;
  fetch?: typeof fetch;
}

/** `?access=` added to a URL when there is an access token. */
function withAccess(url: string, access: string | null | undefined, extra?: Record<string, string>): string {
  const params = new URLSearchParams(extra);
  if (access) params.set('access', access);
  const query = params.toString();
  return query ? `${url}?${query}` : url;
}

/** `url` without trailing slashes (a loop: a `/\/+$/` regex backtracks on long input). */
function withoutTrailingSlashes(url: string): string {
  let end = url.length;
  while (end > 0 && url[end - 1] === '/') end -= 1;
  return url.slice(0, end);
}

export function createDrivePublicLinkApi(options: DrivePublicLinkOptions) {
  const base = withoutTrailingSlashes(options.baseUrl);
  const doFetch = options.fetch ?? ((input: RequestInfo | URL, init?: RequestInit) => fetch(input, init));
  const linkUrl = (token: string) => `${base}/public/drive/links/${encodeURIComponent(token)}`;

  async function call<T>(method: 'GET' | 'POST', url: string, body?: unknown): Promise<T> {
    const response = await doFetch(url, {
      method,
      credentials: 'omit',
      cache: 'no-store',
      referrerPolicy: 'no-referrer',
      headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const json: unknown = await response.json().catch(() => null);
    if (!response.ok) {
      const error = (json as { error?: { message?: unknown; code?: unknown } } | null)?.error;
      throw new DrivePublicLinkError(
        typeof error?.message === 'string' ? error.message : `Request failed with status ${response.status}`,
        response.status,
        typeof error?.code === 'string' ? error.code : null,
      );
    }
    return (json as { data: T }).data;
  }

  return {
    /** What the link opens; `file` is null until the password was given. */
    get(token: string, access?: string | null): Promise<DrivePublicLinkView> {
      return call('GET', withAccess(linkUrl(token), access));
    },
    /** Trade the password for an access token. */
    unlock(token: string, password: string): Promise<DrivePublicLinkAccess> {
      return call('POST', `${linkUrl(token)}/unlock`, { password });
    },
    /** The file's address, for a preview (`img`, `video`, `iframe`) or, with `download`, to save it. */
    contentUrl(token: string, access?: string | null, download = false): string {
      return withAccess(`${linkUrl(token)}/content`, access, download ? { download: '1' } : undefined);
    },
  };
}

export type DrivePublicLinkApi = ReturnType<typeof createDrivePublicLinkApi>;
