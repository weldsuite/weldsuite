/**
 * WeldBooks API client — targets the unified app-api worker.
 *
 * Successor to the legacy worker transport for all accounting calls (WeldBooks
 * was the last module on the obsolete api-worker). Module-singleton on purpose:
 * `accountingApi` in domains/weldbooks.ts is consumed outside React context,
 * so the Clerk token getter and the selected accounting entity are mirrored
 * in here by `ApiClientProvider` and `useCurrentAccountingEntity`.
 */

import { sendWithStepUp } from '@weldsuite/api-client/step-up';
import { apiUrl } from '@/lib/api/public-env';
import { confirmStepUp } from '@/lib/api/step-up';
import { getAuthToken } from '@/lib/auth';
import { getLocale, getTranslations } from '@/lib/i18n';

const API_PREFIX = '/api';

class WeldbooksApiError extends Error {
  status: number;
  body: unknown;
  code: string | null;

  constructor(message: string, status: number, body: unknown) {
    super(message);
    this.name = 'WeldbooksApiError';
    this.status = status;
    this.body = body;
    const code =
      body && typeof body === 'object'
        ? ((body as { error?: { code?: unknown } }).error?.code ?? null)
        : null;
    this.code = typeof code === 'string' ? code : null;
  }
}

/** The currently-selected accounting entity, synced from the Jotai atom in the UI layer. */
let currentAccountingEntityId: string | null = null;
export function setWeldbooksEntityId(id: string | null) {
  currentAccountingEntityId = id;
}

let browserTokenGetter: (() => Promise<string | null>) | null = null;
export function setWeldbooksTokenGetter(getter: (() => Promise<string | null>) | null) {
  browserTokenGetter = getter;
}


async function getAuthHeaders(): Promise<Record<string, string>> {
  const token = browserTokenGetter ? await browserTokenGetter() : await getAuthToken({ waitForLoad: true }); // before the provider mounts
  return {
    'Content-Type': 'application/json',
    // The language of the screen, not the browser's: the AI's explanations and the reports come back in it.
    'Accept-Language': getLocale(),
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
    // Both names carry the same id: books-api reads X-Legal-Entity-Id first and
    // keeps X-Accounting-Entity-Id for old clients.
    ...(currentAccountingEntityId
      ? { 'X-Accounting-Entity-Id': currentAccountingEntityId, 'X-Legal-Entity-Id': currentAccountingEntityId }
      : {}),
  };
}

/**
 * The issues of a refused request body: `@hono/zod-validator` (and the Rust
 * server after it) answers `{ error: { issues: [{ path, message }], name: 'ZodError' } }`.
 * Each issue reads "field: message", so "Expected string, received number" says where.
 */
function zodIssuesMessage(issues: unknown[]): string | null {
  const messages = issues
    .map((issue) => {
      const { message, path } = (issue ?? {}) as { message?: unknown; path?: unknown };
      if (typeof message !== 'string' || !message) return null;
      const field = Array.isArray(path) ? path.filter((p) => typeof p === 'string' || typeof p === 'number').join('.') : '';
      return field ? `${field}: ${message}` : message;
    })
    .filter((m): m is string => m !== null);
  return messages.length > 0 ? messages.join('. ') : null;
}

export function formatErrorMessage(body: unknown, status: number): string {
  const record = body && typeof body === 'object' ? (body as Record<string, unknown>) : undefined;
  const errorValue = record?.error ?? record?.message;
  if (typeof errorValue === 'string') return errorValue;
  if (errorValue && typeof errorValue === 'object') {
    const error = errorValue as Record<string, unknown>;
    if (typeof error.message === 'string') return error.message;
    if (Array.isArray(error.issues)) {
      const issues = zodIssuesMessage(error.issues);
      if (issues) return issues;
    }
  }
  return `Request failed with status ${status}`;
}

async function request<T>(method: string, path: string, data?: unknown): Promise<T> {
  // A sensitive action the API refuses until the person confirms their
  // identity (bank accounts, bank links) goes out once more after they do.
  const response = await sendWithStepUp(
    async () =>
      fetch(apiUrl(`${API_PREFIX}${path}`), {
        method,
        headers: await getAuthHeaders(),
        cache: method === 'GET' ? 'no-store' : undefined,
        body: data !== undefined ? JSON.stringify(data) : undefined,
      }),
    confirmStepUp,
  );

  if (!response.ok) {
    const body = await response.json().catch(() => ({ error: getTranslations('common').toast.requestFailed }));
    throw new WeldbooksApiError(formatErrorMessage(body, response.status), response.status, body);
  }

  if (response.status === 204) return undefined as T;

  const contentType = response.headers.get('content-type') ?? '';
  if (!contentType.includes('application/json')) {
    // XML / HTML downloads (BTW-aangifte XBRL, invoice PDF-HTML)
    return (await response.text()) as unknown as T;
  }
  return response.json();
}

/** A downloaded file: its bytes, the name the server gave it and the response headers (e.g. `X-Warnings`). */
export interface BlobResult {
  blob: Blob;
  filename: string | null;
  headers: Headers;
}

async function requestBlob(path: string, init: { method?: 'GET' | 'POST'; data?: unknown } = {}): Promise<BlobResult> {
  const headers = await getAuthHeaders();
  if (init.data === undefined) delete headers['Content-Type'];
  const response = await fetch(apiUrl(`${API_PREFIX}${path}`), {
    method: init.method ?? 'GET',
    headers,
    cache: 'no-store',
    body: init.data !== undefined ? JSON.stringify(init.data) : undefined,
  });
  if (!response.ok) {
    const body = await response.json().catch(() => ({ error: getTranslations('common').toast.requestFailed }));
    throw new WeldbooksApiError(formatErrorMessage(body, response.status), response.status, body);
  }
  const disposition = response.headers.get('content-disposition');
  const match = disposition ? /filename="?([^";]+)"?/i.exec(disposition) : null;
  return { blob: await response.blob(), filename: match?.[1] ?? null, headers: response.headers };
}

export const weldbooksApi = {
  get: <T>(path: string) => request<T>('GET', path),
  getBlob: (path: string) => requestBlob(path),
  /** POST a JSON body and receive a file (the SPED ECD export). */
  postBlob: (path: string, data?: unknown) => requestBlob(path, { method: 'POST', data: data ?? {} }),
  post: <T>(path: string, data?: unknown) => request<T>('POST', path, data),
  put: <T>(path: string, data?: unknown) => request<T>('PUT', path, data),
  patch: <T>(path: string, data?: unknown) => request<T>('PATCH', path, data),
  delete: <T>(path: string) => request<T>('DELETE', path),
};
