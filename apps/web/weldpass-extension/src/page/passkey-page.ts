/**
 * Passkeys (ADR PASS-013): the script WeldPass runs in a page's own world
 * (`world: MAIN`, at `document_start`, in every frame), because only there
 * can it answer a site's `navigator.credentials.create()` and `.get()`.
 * Chromium has no passkey-provider API for extensions.
 *
 * It wraps those two calls. A request it can read is handed to the content
 * script over `window.postMessage`; the worker decides whether WeldPass
 * answers it. Everything else, and every request the worker turns down, goes
 * to the browser's own implementation with the site's own options, as if
 * WeldPass weren't there.
 *
 * It holds nothing: no key, no token, no list of passkeys. What it hands
 * back is what the server signed for the site's own origin, which the worker
 * took from the browser, not from this page. A page script can post the same
 * messages; that is the same as calling `navigator.credentials` itself.
 *
 * Bundled on its own (`passkey-page.js`, an IIFE) with nothing but
 * `passkey-wire.ts`.
 */

import {
  CONTENT_SOURCE,
  PAGE_SOURCE,
  UNSUPPORTED_EXTENSIONS,
  fromBase64url,
  toBase64url,
  type CreateRequestJson,
  type CredentialRefJson,
  type PageToContent,
  type PasskeyErrorName,
  type PasskeyRequestJson,
  type PasskeyResultJson,
} from '../lib/passkey-wire';

/** Set on the window once installed: an update injecting again doesn't wrap twice. */
const MARK = Symbol.for('weldpass.passkeys');
/** A modal request waits this long for the content script, then goes to the browser. */
const READY_TIMEOUT_MS = 3000;
/** A conditional request (made at page load, before `document_idle`) waits longer. */
const READY_TIMEOUT_CONDITIONAL_MS = 15_000;

const MESSAGES: Record<PasskeyErrorName, string> = {
  NotAllowedError: 'The operation either timed out or was not allowed.',
  InvalidStateError: 'The authenticator already contains one of the credentials registered with the relying party.',
  AbortError: 'The operation was aborted.',
};

type ExtensionsInput = Record<string, unknown> | undefined;

interface ProviderWindow {
  navigator: Navigator;
  location: Location;
  crypto: Crypto;
  CredentialsContainer: typeof CredentialsContainer;
  PublicKeyCredential: typeof PublicKeyCredential;
  AuthenticatorAssertionResponse: typeof AuthenticatorAssertionResponse;
  AuthenticatorAttestationResponse: typeof AuthenticatorAttestationResponse;
  addEventListener: Window['addEventListener'];
  postMessage: (message: unknown, targetOrigin: string) => void;
  setTimeout: typeof setTimeout;
  clearTimeout: typeof clearTimeout;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

function bytesOf(value: unknown): Uint8Array | null {
  if (value instanceof ArrayBuffer) return new Uint8Array(value);
  if (ArrayBuffer.isView(value)) return new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
  return null;
}

function b64(value: unknown): string | null {
  const bytes = bytesOf(value);
  return bytes ? toBase64url(bytes) : null;
}

function buffer(text: string): ArrayBuffer {
  const bytes = fromBase64url(text);
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
}

/** Null when the list holds something that isn't a credential reference. */
function credentialRefs(list: unknown): CredentialRefJson[] | null | undefined {
  if (list === undefined || list === null) return undefined;
  if (!Array.isArray(list)) return null;
  const refs: CredentialRefJson[] = [];
  for (const entry of list) {
    const id = isRecord(entry) ? b64(entry.id) : null;
    if (!id) return null;
    refs.push({ id });
  }
  return refs;
}

function wantsUnsupportedExtension(extensions: ExtensionsInput): boolean {
  return isRecord(extensions) && UNSUPPORTED_EXTENSIONS.some((name) => extensions[name] !== undefined);
}

const text = (value: unknown): string | undefined => (typeof value === 'string' ? value : undefined);

/** A `get` request as JSON, or null when WeldPass leaves it to the browser. */
export function readGetOptions(options: CredentialRequestOptions | undefined): PasskeyRequestJson | null {
  const publicKey = options?.publicKey as unknown;
  if (!options || !isRecord(publicKey) || options.mediation === 'silent') return null;
  if (wantsUnsupportedExtension(publicKey.extensions as ExtensionsInput)) return null;
  const challenge = b64(publicKey.challenge);
  const allowCredentials = credentialRefs(publicKey.allowCredentials);
  if (!challenge || allowCredentials === null) return null;
  return {
    kind: 'get',
    mediation: options.mediation === 'conditional' || options.mediation === 'required' ? options.mediation : 'optional',
    publicKey: {
      challenge,
      ...(text(publicKey.rpId) !== undefined ? { rpId: text(publicKey.rpId) } : {}),
      ...(allowCredentials ? { allowCredentials } : {}),
      ...(text(publicKey.userVerification) ? { userVerification: text(publicKey.userVerification) } : {}),
    },
  };
}

/** `{ [key]: value }` when the value is there, `{}` otherwise: for spreading optional fields. */
function present<K extends string, V>(key: K, value: V | undefined): Partial<Record<K, V>> {
  return value === undefined ? {} : ({ [key]: value } as Record<K, V>);
}

function readParams(value: unknown): CreateRequestJson['pubKeyCredParams'] | null {
  if (!Array.isArray(value)) return null;
  const params: CreateRequestJson['pubKeyCredParams'] = [];
  for (const param of value) {
    if (!isRecord(param) || typeof param.type !== 'string' || typeof param.alg !== 'number') return null;
    params.push({ type: param.type, alg: param.alg });
  }
  return params;
}

function readUser(user: unknown): CreateRequestJson['user'] | null {
  if (!isRecord(user)) return null;
  const id = b64(user.id);
  if (!id || typeof user.name !== 'string') return null;
  return { id, name: user.name, ...present('displayName', text(user.displayName)) };
}

function readSelection(value: unknown): Pick<CreateRequestJson, 'authenticatorSelection'> {
  if (!isRecord(value)) return {};
  return {
    authenticatorSelection: {
      ...present('authenticatorAttachment', text(value.authenticatorAttachment) || undefined),
      ...present('residentKey', text(value.residentKey) || undefined),
      ...present('requireResidentKey', typeof value.requireResidentKey === 'boolean' ? value.requireResidentKey : undefined),
      ...present('userVerification', text(value.userVerification) || undefined),
    },
  };
}

/** A `create` request as JSON, or null when WeldPass leaves it to the browser. */
export function readCreateOptions(options: CredentialCreationOptions | undefined): PasskeyRequestJson | null {
  const publicKey = options?.publicKey as unknown;
  // A conditional create registers silently after a password sign-in; WeldPass
  // saves a passkey only after a click in its own dialog, so that one is the browser's.
  const mediation = (options as { mediation?: unknown } | undefined)?.mediation;
  if (!options || !isRecord(publicKey) || mediation === 'conditional') return null;
  if (wantsUnsupportedExtension(publicKey.extensions as ExtensionsInput)) return null;
  const { rp } = publicKey;
  const challenge = b64(publicKey.challenge);
  const user = readUser(publicKey.user);
  const pubKeyCredParams = readParams(publicKey.pubKeyCredParams);
  const excludeCredentials = credentialRefs(publicKey.excludeCredentials);
  if (!isRecord(rp) || !challenge || !user || !pubKeyCredParams || excludeCredentials === null) return null;
  return {
    kind: 'create',
    publicKey: {
      challenge,
      rp: { ...present('id', text(rp.id)), ...present('name', text(rp.name)) },
      user,
      pubKeyCredParams,
      ...present('excludeCredentials', excludeCredentials),
      ...readSelection(publicKey.authenticatorSelection),
      ...present('attestation', text(publicKey.attestation) || undefined),
    },
  };
}

/** Own properties shadow the prototype's getters, which would throw on an object the browser didn't make. */
function define(target: object, values: Record<string, unknown>): void {
  for (const [key, value] of Object.entries(values)) {
    Object.defineProperty(target, key, { value, enumerable: true, configurable: true });
  }
}

/**
 * A `PublicKeyCredential` built from the server's answer. The browser's
 * constructors are not callable, so it is an object on their prototypes with
 * its own values: `instanceof` holds, as sites check.
 */
export function buildCredential(
  win: Pick<ProviderWindow, 'PublicKeyCredential' | 'AuthenticatorAssertionResponse' | 'AuthenticatorAttestationResponse'>,
  result: Extract<PasskeyResultJson, { kind: 'assertion' | 'attestation' }>,
  extensions: ExtensionsInput,
): PublicKeyCredential {
  const clientExtensionResults =
    result.kind === 'attestation' && isRecord(extensions) && extensions.credProps ? { credProps: { rk: true } } : {};
  let response: AuthenticatorResponse;
  let responseJson: Record<string, unknown>;
  if (result.kind === 'assertion') {
    response = Object.create(win.AuthenticatorAssertionResponse.prototype) as AuthenticatorAssertionResponse;
    define(response, {
      clientDataJSON: buffer(result.clientDataJSON),
      authenticatorData: buffer(result.authenticatorData),
      signature: buffer(result.signature),
      userHandle: buffer(result.userHandle),
    });
    responseJson = {
      clientDataJSON: result.clientDataJSON,
      authenticatorData: result.authenticatorData,
      signature: result.signature,
      userHandle: result.userHandle,
    };
  } else {
    response = Object.create(win.AuthenticatorAttestationResponse.prototype) as AuthenticatorAttestationResponse;
    const transports = [...result.transports];
    define(response, {
      clientDataJSON: buffer(result.clientDataJSON),
      attestationObject: buffer(result.attestationObject),
      getTransports: () => [...transports],
      getAuthenticatorData: () => buffer(result.authenticatorData),
      getPublicKey: () => buffer(result.publicKey),
      getPublicKeyAlgorithm: () => result.publicKeyAlgorithm,
    });
    responseJson = {
      clientDataJSON: result.clientDataJSON,
      attestationObject: result.attestationObject,
      authenticatorData: result.authenticatorData,
      publicKey: result.publicKey,
      publicKeyAlgorithm: result.publicKeyAlgorithm,
      transports,
    };
  }
  const credential = Object.create(win.PublicKeyCredential.prototype) as PublicKeyCredential;
  define(credential, {
    id: result.id,
    rawId: buffer(result.id),
    type: 'public-key',
    authenticatorAttachment: 'platform',
    response,
    getClientExtensionResults: () => ({ ...clientExtensionResults }),
    toJSON: () => ({
      id: result.id,
      rawId: result.id,
      type: 'public-key',
      authenticatorAttachment: 'platform',
      clientExtensionResults: { ...clientExtensionResults },
      response: { ...responseJson },
    }),
  });
  return credential;
}

/** Wrap `navigator.credentials` in this window. Does nothing a second time, or where WebAuthn is missing. */
export function installPasskeyProvider(win: ProviderWindow): void {
  const record = win as unknown as Record<symbol, unknown>;
  const proto = win.CredentialsContainer?.prototype;
  if (record[MARK] || !proto || typeof win.PublicKeyCredential !== 'function') return;
  record[MARK] = true;

  const originalGet = proto.get;
  const originalCreate = proto.create;
  let ready = false;
  /** What the content script said: WeldPass answers passkey requests here. */
  let offersPasskeys = false;
  const waiters = new Set<() => void>();
  const pending = new Map<string, (result: PasskeyResultJson) => void>();

  // '/': this window's own origin only; no other frame reads these messages.
  const post = (message: PageToContent) => win.postMessage(message, '/');

  win.addEventListener('message', (event: MessageEvent) => {
    const data: unknown = event.data;
    // Only this document's content script, posting to this window.
    if (event.source !== (win as unknown) || event.origin !== win.location.origin) return;
    if (!isRecord(data) || data.source !== CONTENT_SOURCE) return;
    if (data.type === 'ready') {
      ready = true;
      offersPasskeys = data.passkeys === true;
      for (const wake of waiters) wake();
      waiters.clear();
    } else if (data.type === 'result' && typeof data.id === 'string' && isRecord(data.result)) {
      pending.get(data.id)?.(data.result as PasskeyResultJson);
    }
  });

  function whenReady(timeout: number): Promise<boolean> {
    if (ready) return Promise.resolve(true);
    return new Promise((resolve) => {
      const wake = () => {
        win.clearTimeout(timer);
        resolve(true);
      };
      const timer = win.setTimeout(() => {
        waiters.delete(wake);
        resolve(false);
      }, timeout);
      waiters.add(wake);
    });
  }

  function requestId(): string {
    return typeof win.crypto?.randomUUID === 'function'
      ? win.crypto.randomUUID()
      : toBase64url(win.crypto.getRandomValues(new Uint8Array(16))).replace(/_/g, '-');
  }

  async function run<O extends CredentialRequestOptions | CredentialCreationOptions>(
    options: O,
    request: PasskeyRequestJson,
    original: (options: O) => Promise<Credential | null>,
  ): Promise<Credential | null> {
    const signal = options.signal ?? undefined;
    const conditional = request.kind === 'get' && request.mediation === 'conditional';
    if (signal?.aborted || !(await whenReady(conditional ? READY_TIMEOUT_CONDITIONAL_MS : READY_TIMEOUT_MS))) {
      return original(options);
    }
    const extensions = (options.publicKey as { extensions?: ExtensionsInput } | undefined)?.extensions;
    const id = requestId();

    return new Promise<Credential | null>((resolve, reject) => {
      let settled = false;
      let browser: AbortController | null = null;

      /** Ends WeldPass's part of the request, once: false when it had ended already. */
      const claim = () => {
        if (settled) return false;
        settled = true;
        pending.delete(id);
        signal?.removeEventListener('abort', onAbort);
        return true;
      };
      const onAbort = () => {
        post({ source: PAGE_SOURCE, type: 'abort', id });
        if (claim()) reject(signal?.reason ?? new DOMException(MESSAGES.AbortError, 'AbortError'));
      };
      signal?.addEventListener('abort', onAbort, { once: true });

      /** The browser's own request, alongside WeldPass's offer: whichever answers first wins. */
      const race = async () => {
        browser = new AbortController();
        const own = signal ? AbortSignal.any([signal, browser.signal]) : browser.signal;
        let outcome: { credential: Credential | null } | { error: unknown };
        try {
          outcome = { credential: await original({ ...options, signal: own }) };
        } catch (error) {
          outcome = { error };
        }
        // Aborted by us (WeldPass answered) or by the site (handled above).
        if (settled) return;
        post({ source: PAGE_SOURCE, type: 'abort', id });
        claim();
        if ('error' in outcome) reject(outcome.error);
        else resolve(outcome.credential);
      };

      pending.set(id, (result) => {
        if (settled) return;
        switch (result.kind) {
          case 'native':
            if (!browser && claim()) original(options).then(resolve, reject);
            return;
          case 'race':
            if (!browser) void race();
            return;
          case 'error':
            if (claim()) reject(new DOMException(MESSAGES[result.name] ?? MESSAGES.NotAllowedError, result.name));
            browser?.abort();
            return;
          case 'assertion':
          case 'attestation':
            if (claim()) resolve(buildCredential(win, result, extensions));
            browser?.abort();
            return;
        }
      });
      post({ source: PAGE_SOURCE, type: 'request', id, request });
    });
  }

  function get(this: CredentialsContainer, options?: CredentialRequestOptions): Promise<Credential | null> {
    const original = (next?: CredentialRequestOptions) => originalGet.call(this, next);
    const request = readGetOptions(options);
    return request && options ? run(options, request, original) : original(options);
  }

  function create(this: CredentialsContainer, options?: CredentialCreationOptions): Promise<Credential | null> {
    const original = (next?: CredentialCreationOptions) => originalCreate.call(this, next);
    const request = readCreateOptions(options);
    return request && options ? run(options, request, original) : original(options);
  }

  Object.defineProperty(proto, 'get', { value: get, configurable: true, writable: true });
  Object.defineProperty(proto, 'create', { value: create, configurable: true, writable: true });

  // Where WeldPass answers passkeys (on, signed in, the top frame), it is a
  // platform authenticator that can verify the person (through WeldID), so
  // sites that check first offer passkeys and the autofill flow even where the
  // browser alone has neither. Elsewhere the browser's own answers stand.
  // Conditional create stays the browser's answer (see above).
  const statics = win.PublicKeyCredential as unknown as Record<string, unknown>;
  const offered = async () => (await whenReady(READY_TIMEOUT_MS)) && offersPasskeys;
  /** A static that answers `claim` where WeldPass offers passkeys, and as the browser does elsewhere. */
  const wrapStatic = (name: string, claim: (own: () => Promise<unknown>) => Promise<unknown>) => {
    const original: unknown = statics[name];
    if (typeof original !== 'function') return;
    const own = () => Promise.resolve(original.call(win.PublicKeyCredential) as unknown);
    Object.defineProperty(statics, name, {
      value: async () => ((await offered()) ? claim(own) : own()),
      configurable: true,
      writable: true,
    });
  };
  wrapStatic('isUserVerifyingPlatformAuthenticatorAvailable', async () => true);
  wrapStatic('isConditionalMediationAvailable', async () => true);
  wrapStatic('getClientCapabilities', async (own) => ({
    ...((await own()) as Record<string, boolean>),
    conditionalGet: true,
    passkeyPlatformAuthenticator: true,
    userVerifyingPlatformAuthenticator: true,
  }));

  // The content script may already be there (an update injecting into open tabs).
  post({ source: PAGE_SOURCE, type: 'hello' });
}
