/**
 * Passkeys (ADR PASS-013): what crosses from the page's own world to the
 * worker, and the checks the worker makes before WeldPass answers a site's
 * `navigator.credentials` call.
 *
 * Everything a page sends is untrusted: it is read here field by field, with
 * sizes capped, and anything unexpected means "not ours" (the browser's own
 * flow), never a guess. The page's origin never comes from the page: the
 * worker takes it from the content script's sender URL, which the browser
 * sets.
 *
 * Binary values travel as base64url without padding.
 */

import { isPublicSuffix } from '@weldsuite/app-api-client/schemas/weldpass-passwords';
import type { PasskeyUserVerification } from '@weldsuite/app-api-client/schemas/weldpass-passkeys';
import {
  BASE64URL,
  toBase64url,
  type CreateRequestJson,
  type CredentialRefJson,
  type GetRequestJson,
  type PasskeyMediation,
  type PasskeyRequestJson,
} from './passkey-wire';

export * from './passkey-wire';

// ── reading what the page sent ──────────────────────────────────────────────

/** A WebAuthn challenge is at least 16 bytes; 1 KiB is far more than any site sends. */
const MAX_CHALLENGE = 1366;
const MAX_CREDENTIAL_ID = 1366;
const MAX_CREDENTIALS = 100;
const MAX_USER_HANDLE = 86;
const MAX_NAME = 255;
const MAX_PARAMS = 32;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

function b64(value: unknown, max: number, min = 1): string | null {
  return typeof value === 'string' && value.length >= min && value.length <= max && BASE64URL.test(value)
    ? value
    : null;
}

function text(value: unknown, max: number): string | undefined {
  return typeof value === 'string' ? value.slice(0, max) : undefined;
}

function word(value: unknown): string | undefined {
  return typeof value === 'string' && value.length <= 32 ? value : undefined;
}

/** A list of credential references; null when the page sent something that isn't one. */
function credentialRefs(value: unknown): CredentialRefJson[] | null | undefined {
  if (value === undefined) return undefined;
  if (!Array.isArray(value) || value.length > MAX_CREDENTIALS) return null;
  const refs: CredentialRefJson[] = [];
  for (const entry of value) {
    const id = isRecord(entry) ? b64(entry.id, MAX_CREDENTIAL_ID) : null;
    if (!id) return null;
    refs.push({ id });
  }
  return refs;
}

const MEDIATIONS = new Set<PasskeyMediation>(['conditional', 'optional', 'required', 'silent']);

function readGet(publicKey: Record<string, unknown>): GetRequestJson | null {
  const challenge = b64(publicKey.challenge, MAX_CHALLENGE, 16);
  const allowCredentials = credentialRefs(publicKey.allowCredentials);
  if (!challenge || allowCredentials === null) return null;
  if (publicKey.rpId !== undefined && typeof publicKey.rpId !== 'string') return null;
  return {
    challenge,
    ...(typeof publicKey.rpId === 'string' ? { rpId: publicKey.rpId } : {}),
    ...(allowCredentials ? { allowCredentials } : {}),
    ...(word(publicKey.userVerification) ? { userVerification: word(publicKey.userVerification) } : {}),
  };
}

/** `{ [key]: value }` when the value is there, `{}` otherwise: for spreading optional fields. */
function present<K extends string, V>(key: K, value: V | undefined): Partial<Record<K, V>> {
  return value === undefined ? {} : ({ [key]: value } as Record<K, V>);
}

function readParams(value: unknown): CreateRequestJson['pubKeyCredParams'] | null {
  if (!Array.isArray(value) || value.length > MAX_PARAMS) return null;
  const params: CreateRequestJson['pubKeyCredParams'] = [];
  for (const param of value) {
    if (!isRecord(param) || typeof param.type !== 'string' || !Number.isInteger(param.alg)) return null;
    params.push({ type: param.type.slice(0, 32), alg: param.alg as number });
  }
  return params;
}

function readRp(rp: unknown): CreateRequestJson['rp'] | null {
  if (!isRecord(rp) || (rp.id !== undefined && typeof rp.id !== 'string')) return null;
  return {
    ...present('id', typeof rp.id === 'string' ? rp.id : undefined),
    ...present('name', text(rp.name, MAX_NAME)),
  };
}

function readUser(user: unknown): CreateRequestJson['user'] | null {
  if (!isRecord(user)) return null;
  const id = b64(user.id, MAX_USER_HANDLE);
  if (!id || typeof user.name !== 'string' || user.name.length > MAX_NAME) return null;
  return { id, name: user.name, ...present('displayName', text(user.displayName, MAX_NAME)) };
}

function readSelection(value: unknown): Pick<CreateRequestJson, 'authenticatorSelection'> {
  if (!isRecord(value)) return {};
  return {
    authenticatorSelection: {
      ...present('authenticatorAttachment', word(value.authenticatorAttachment)),
      ...present('residentKey', word(value.residentKey)),
      ...present('requireResidentKey', typeof value.requireResidentKey === 'boolean' ? value.requireResidentKey : undefined),
      ...present('userVerification', word(value.userVerification)),
    },
  };
}

function readCreate(publicKey: Record<string, unknown>): CreateRequestJson | null {
  const challenge = b64(publicKey.challenge, MAX_CHALLENGE, 16);
  const rp = readRp(publicKey.rp);
  const user = readUser(publicKey.user);
  const pubKeyCredParams = readParams(publicKey.pubKeyCredParams);
  const excludeCredentials = credentialRefs(publicKey.excludeCredentials);
  if (!challenge || !rp || !user || !pubKeyCredParams || excludeCredentials === null) return null;
  return {
    challenge,
    rp,
    user,
    pubKeyCredParams,
    ...present('excludeCredentials', excludeCredentials),
    ...readSelection(publicKey.authenticatorSelection),
    ...present('attestation', word(publicKey.attestation)),
  };
}

/** A request as the page sent it, checked; null when it isn't one WeldPass reads. */
export function readPasskeyRequest(raw: unknown): PasskeyRequestJson | null {
  if (!isRecord(raw) || !isRecord(raw.publicKey)) return null;
  if (raw.kind === 'get') {
    const mediation = typeof raw.mediation === 'string' && MEDIATIONS.has(raw.mediation as PasskeyMediation)
      ? (raw.mediation as PasskeyMediation)
      : 'optional';
    const publicKey = readGet(raw.publicKey);
    return publicKey ? { kind: 'get', mediation, publicKey } : null;
  }
  if (raw.kind === 'create') {
    const publicKey = readCreate(raw.publicKey);
    return publicKey ? { kind: 'create', publicKey } : null;
  }
  return null;
}

// ── which requests WeldPass answers ─────────────────────────────────────────

export type RpVerdict =
  | { ok: true; origin: string; host: string; rpId: string }
  | { ok: false; reason: 'insecure-page' | 'bad-rp-id' };

function isIpAddress(host: string): boolean {
  return /^\d{1,3}(\.\d{1,3}){3}$/.test(host) || host.startsWith('[');
}

/** A page script's request id: what `crypto.randomUUID()` makes, or close to it. */
export function isRequestId(value: unknown): value is string {
  return typeof value === 'string' && value.length >= 8 && value.length <= 64 && /^[A-Za-z0-9-]+$/.test(value);
}

/**
 * The page's origin and the RP id it asks for, when WebAuthn would allow the
 * pair: an `https:` page (or `http://localhost`), and an RP id that is the
 * page's host or a parent of it, never a public suffix. With no RP id, the
 * page's host. `frameUrl` is the sender URL the browser reported.
 */
export function rpVerdict(frameUrl: string, requestedRpId: string | undefined): RpVerdict {
  let url: URL;
  try {
    url = new URL(frameUrl);
  } catch {
    return { ok: false, reason: 'insecure-page' };
  }
  const host = url.hostname.toLowerCase();
  const local = url.protocol === 'http:' && host === 'localhost';
  if (!(url.protocol === 'https:' || local) || !host) return { ok: false, reason: 'insecure-page' };

  // WebAuthn takes no IP address as an RP id, and neither does the server.
  if (isIpAddress(host)) return { ok: false, reason: 'bad-rp-id' };
  const rpId = (requestedRpId ?? host).toLowerCase();
  if (rpId === host) return { ok: true, origin: url.origin, host, rpId };
  if (!rpId.includes('.') || !host.endsWith(`.${rpId}`) || isPublicSuffix(rpId)) {
    return { ok: false, reason: 'bad-rp-id' };
  }
  return { ok: true, origin: url.origin, host, rpId };
}

/** The user verification a request asks for, `preferred` when it names none or something unknown. */
export function userVerificationOf(request: PasskeyRequestJson): PasskeyUserVerification {
  const asked =
    request.kind === 'get' ? request.publicKey.userVerification : request.publicKey.authenticatorSelection?.userVerification;
  return asked === 'required' || asked === 'discouraged' ? asked : 'preferred';
}

/** COSE ES256: the only algorithm WeldPass makes keys for. */
export const ES256 = -7;

/**
 * Why WeldPass leaves a create request to the browser, or null when it can
 * offer to save it: a site that wants a security key or a phone, attestation
 * for enterprise, or no ES256 among the algorithms it takes.
 */
export function createUnsupported(request: CreateRequestJson): 'attachment' | 'attestation' | 'algorithm' | null {
  if (request.authenticatorSelection?.authenticatorAttachment === 'cross-platform') return 'attachment';
  if (request.attestation === 'enterprise') return 'attestation';
  // An empty list means the defaults, which include ES256.
  const params = request.pubKeyCredParams;
  if (params.length > 0 && !params.some((param) => param.type === 'public-key' && param.alg === ES256)) {
    return 'algorithm';
  }
  return null;
}

/**
 * `clientDataJSON`, built by the worker, never by the page: the type, the
 * site's challenge and the origin the browser reported for the frame, in the
 * order the WebAuthn spec serialises them. Base64url.
 */
export function clientDataJSON(type: 'webauthn.get' | 'webauthn.create', challenge: string, origin: string): string {
  const json = JSON.stringify({ type, challenge, origin, crossOrigin: false });
  return toBase64url(new TextEncoder().encode(json));
}

/** Whether the RP id names WeldPass's own sign-in server (the issuer's host or a parent of it). */
export function isOwnSignInServer(rpId: string, issuer: string | null | undefined): boolean {
  if (!issuer) return false;
  let host: string;
  try {
    host = new URL(issuer).hostname.toLowerCase();
  } catch {
    return false;
  }
  return host === rpId || host.endsWith(`.${rpId}`);
}
