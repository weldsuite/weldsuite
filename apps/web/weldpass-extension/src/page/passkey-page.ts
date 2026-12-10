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

/** A `create` request as JSON, or null when WeldPass leaves it to the browser. */
export function readCreateOptions(options: CredentialCreationOptions | undefined): PasskeyRequestJson | null {
  const publicKey = options?.publicKey as unknown;
  // A conditional create registers silently after a password sign-in; WeldPass
  // saves a passkey only after a click in its own dialog, so that one is the browser's.
  const mediation = (options as { mediation?: unknown } | undefined)?.mediation;
  if (!options || !isRecord(publicKey) || mediation === 'conditional') return null;
  if (wantsUnsupportedExtension(publicKey.extensions as ExtensionsInput)) return null;
  const { rp, user, pubKeyCredParams, authenticatorSelection } = publicKey;
  if (!isRecord(rp) || !isRecord(user) || !Array.isArray(pubKeyCredParams)) return null;
  const challenge = b64(publicKey.challenge);
  const userId = b64(user.id);
  const excludeCredentials = credentialRefs(publicKey.excludeCredentials);
  if (!challenge || !userId || typeof user.name !== 'string' || excludeCredentials === null) return null;
  const params: CreateRequestJson['pubKeyCredParams'] = [];
  for (const param of pubKeyCredParams) {
    if (!isRecord(param) || typeof param.type !== 'string' || typeof param.alg !== 'number') return null;
    params.push({ type: param.type, alg: param.alg });
  }
  const selection = isRecord(authenticatorSelection) ? authenticatorSelection : null;
  return {
    kind: 'create',
    publicKey: {
      challenge,
      rp: {
        ...(text(rp.id) !== undefined ? { id: text(rp.id) } : {}),
        ...(text(rp.name) !== undefined ? { name: text(rp.name) } : {}),
      },
      user: {
        id: userId,
        name: user.name,
        ...(text(user.displayName) !== undefined ? { displayName: text(user.displayName) } : {}),
      },
      pubKeyCredParams: params,
      ...(excludeCredentials ? { excludeCredentials } : {}),
      ...(selection
        ? {
            authenticatorSelection: {
              ...(text(selection.authenticatorAttachment) ? { authenticatorAttachment: text(selection.authenticatorAttachment) } : {}),
              ...(text(selection.residentKey) ? { residentKey: text(selection.residentKey) } : {}),
              ...(typeof selection.requireResidentKey === 'boolean' ? { requireResidentKey: selection.requireResidentKey } : {}),
              ...(text(selection.userVerification) ? { userVerification: text(selection.userVerification) } : {}),
            },
          }
        : {}),
      ...(text(publicKey.attestation) ? { attestation: text(publicKey.attestation) } : {}),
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
  const waiters = new Set<() => void>();
  const pending = new Map<string, (result: PasskeyResultJson) => void>();

  // '/': this window's own origin only; no other frame reads these messages.
  const post = (message: PageToContent) => win.postMessage(message, '/');

  win.addEventListener('message', (event: MessageEvent) => {
    const data: unknown = event.data;
    if (event.source !== (win as unknown) || !isRecord(data) || data.source !== CONTENT_SOURCE) return;
    if (data.type === 'ready') {
      ready = true;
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

      const finish = (settle: () => void) => {
        if (settled) return;
        settled = true;
        pending.delete(id);
        signal?.removeEventListener('abort', onAbort);
        settle();
      };
      const onAbort = () => {
        post({ source: PAGE_SOURCE, type: 'abort', id });
        finish(() => reject(signal?.reason ?? new DOMException(MESSAGES.AbortError, 'AbortError')));
      };
      signal?.addEventListener('abort', onAbort, { once: true });

      /** The browser's own request, alongside WeldPass's offer: whichever answers first wins. */
      const race = () => {
        browser = new AbortController();
        const own = signal ? AbortSignal.any([signal, browser.signal]) : browser.signal;
        original({ ...options, signal: own }).then(
          (credential) => {
            if (settled) return;
            post({ source: PAGE_SOURCE, type: 'abort', id });
            finish(() => resolve(credential));
          },
          (error: unknown) => {
            // Aborted by us (WeldPass answered) or by the site (handled above).
            if (settled) return;
            post({ source: PAGE_SOURCE, type: 'abort', id });
            finish(() => reject(error));
          },
        );
      };

      pending.set(id, (result) => {
        if (settled) return;
        switch (result.kind) {
          case 'native':
            if (!browser) finish(() => original(options).then(resolve, reject));
            return;
          case 'race':
            if (!browser) race();
            return;
          case 'error':
            finish(() => reject(new DOMException(MESSAGES[result.name] ?? MESSAGES.NotAllowedError, result.name)));
            browser?.abort();
            return;
          case 'assertion':
          case 'attestation':
            finish(() => resolve(buildCredential(win, result, extensions)));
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

  // WeldPass is a platform authenticator that can verify the person (through
  // WeldID), so sites that check first offer passkeys and the autofill flow
  // even where the browser alone has neither. Conditional create stays the
  // browser's answer (see above).
  const statics = win.PublicKeyCredential as unknown as Record<string, unknown>;
  for (const name of ['isUserVerifyingPlatformAuthenticatorAvailable', 'isConditionalMediationAvailable']) {
    Object.defineProperty(statics, name, { value: () => Promise.resolve(true), configurable: true, writable: true });
  }
  const capabilities = statics.getClientCapabilities;
  if (typeof capabilities === 'function') {
    const original = capabilities as () => Promise<Record<string, boolean>>;
    Object.defineProperty(statics, 'getClientCapabilities', {
      value: async () => ({
        ...(await original.call(win.PublicKeyCredential)),
        conditionalGet: true,
        passkeyPlatformAuthenticator: true,
        userVerifyingPlatformAuthenticator: true,
      }),
      configurable: true,
      writable: true,
    });
  }

  // The content script may already be there (an update injecting into open tabs).
  post({ source: PAGE_SOURCE, type: 'hello' });
}
