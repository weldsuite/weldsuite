/**
 * Test data through the platform's own API (`/api/*`), as the signed-in test
 * user: what the browser does, so there is no test-only route to keep alive.
 *
 * Configured by env vars (`.env.test`):
 *   TEST_API_URL       base URL of the backend (http://localhost:8080 for the
 *                      stack in rust/deploy/local).
 *   TEST_ACCESS_TOKEN  a session token for that backend. Without it, the
 *                      session `auth.setup.ts` saved after signing in is used.
 */

import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';

/** The signed-in session `auth.setup.ts` saves and the browser projects start from. */
export const AUTH_FILE = path.join(__dirname, '../.auth/user.json');

interface StorageState {
  origins?: { localStorage?: { name: string; value: string }[] }[];
}

interface CatalogApp {
  code: string;
  isInstalled: boolean;
}

/** An answer of the API other than 2xx. */
export class ApiError extends Error {
  constructor(
    request: string,
    readonly status: number,
    body: string,
  ) {
    super(`${request}: ${status} ${body}`);
    this.name = 'ApiError';
  }
}

/** Whether specs can seed through the API. False = they skip. */
export function canSeed(): boolean {
  return Boolean(process.env.TEST_API_URL);
}

function savedToken(): string | null {
  if (!existsSync(AUTH_FILE)) return null;
  const state = JSON.parse(readFileSync(AUTH_FILE, 'utf8')) as StorageState;
  const entry = (state.origins ?? [])
    .flatMap((origin) => origin.localStorage ?? [])
    .find((item) => item.name.startsWith('oidc.user:'));
  if (!entry) return null;
  return (JSON.parse(entry.value) as { access_token?: string }).access_token ?? null;
}

function accessToken(): string {
  const token = process.env.TEST_ACCESS_TOKEN || savedToken();
  if (!token) throw new Error('No session: set TEST_ACCESS_TOKEN, or run the `setup` project first');
  return token;
}

/** The claims of a JWT, unverified: the backend checks the token, this only reads it. */
export function tokenClaims(token: string): Record<string, unknown> & { sub: string; exp: number } {
  return JSON.parse(Buffer.from(token.split('.')[1] ?? '', 'base64url').toString('utf8'));
}

async function call<T>(method: string, route: string, body?: unknown): Promise<T> {
  const base = process.env.TEST_API_URL?.replace(/\/$/, '');
  if (!base) throw new Error('TEST_API_URL is not set. Add it to apps/web/platform/.env.test');
  const res = await fetch(`${base}/api${route}`, {
    method,
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${accessToken()}` },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  if (!res.ok) throw new ApiError(`${method} /api${route}`, res.status, text);
  return (text ? (JSON.parse(text) as { data: T }).data : undefined) as T;
}

/** The answer to a create is the new id alone, so the name comes from here. */
export async function createProject(input: { name?: string }): Promise<{ id: string; name: string }> {
  const name = input.name ?? `E2E Project ${Date.now().toString(36)}`;
  const { id } = await call<{ id: string }>('POST', '/projects', { ...input, name });
  return { id, name };
}

/** Assigned to the test user unless `input` says otherwise: My Tasks only lists your own. */
export function createTask(input: { title?: string }): Promise<{ id: string; title: string }> {
  return call('POST', '/tasks', {
    title: `E2E Task ${Date.now().toString(36)}`,
    assigneeId: tokenClaims(accessToken()).sub,
    ...input,
  });
}

/** Delete a row a test made; one that is already gone is fine. */
export async function deleteRow(collection: 'projects' | 'tasks', id: string): Promise<{ deleted: boolean }> {
  try {
    await call('DELETE', `/${collection}/${id}`);
    return { deleted: true };
  } catch (err) {
    if (err instanceof ApiError && err.status === 404) return { deleted: false };
    throw err;
  }
}

/**
 * Install every app of the catalogue. A new workspace has none, and
 * AppAccessGuard then sends every module route home. An app that needs
 * WeldSuite's approval (403, WeldReach) is left out.
 */
export async function installApps(): Promise<void> {
  const apps = await call<CatalogApp[]>('GET', '/app-catalog?codes=canonical');
  for (const app of apps.filter((a) => !a.isInstalled)) {
    try {
      await call('POST', `/app-catalog/${app.code}/install`, {});
    } catch (err) {
      if (!(err instanceof ApiError && err.status === 403)) throw err;
      console.warn(`[e2e] ${app.code} needs approval and was not installed`);
    }
  }
}

/** WeldBooks answers 400 on every page until the workspace has a company. */
export async function ensureCompany(): Promise<void> {
  const entities = await call<unknown[]>('GET', '/accounting-entities');
  if (entities.length > 0) return;
  await call('POST', '/accounting-entities', {
    name: 'E2E Company',
    legalName: 'E2E Company B.V.',
    jurisdictionCode: 'NL',
    baseCurrency: 'EUR',
    isDefault: true,
  });
}
