/**
 * Passkeys (ADR PASS-013): the shapes that cross between the page script (in
 * the page's own world), the content script and the worker, and base64url.
 *
 * No imports: the page script bundles this file, and must stay small and free
 * of anything the page could reach into.
 */

export interface CredentialRefJson {
  id: string;
}

/** `PublicKeyCredentialRequestOptions`, as the page script sends it. */
export interface GetRequestJson {
  challenge: string;
  rpId?: string;
  allowCredentials?: CredentialRefJson[];
  userVerification?: string;
}

/** `PublicKeyCredentialCreationOptions`, as the page script sends it. */
export interface CreateRequestJson {
  challenge: string;
  rp: { id?: string; name?: string };
  user: { id: string; name: string; displayName?: string };
  pubKeyCredParams: Array<{ type: string; alg: number }>;
  excludeCredentials?: CredentialRefJson[];
  authenticatorSelection?: {
    authenticatorAttachment?: string;
    residentKey?: string;
    requireResidentKey?: boolean;
    userVerification?: string;
  };
  attestation?: string;
}

export type PasskeyMediation = 'conditional' | 'optional' | 'required' | 'silent';

export type PasskeyRequestJson =
  | { kind: 'get'; mediation: PasskeyMediation; publicKey: GetRequestJson }
  | { kind: 'create'; publicKey: CreateRequestJson };

/** The `DOMException` names WeldPass rejects with, as the browser would. */
export type PasskeyErrorName = 'NotAllowedError' | 'InvalidStateError' | 'AbortError';

/** What the page script does with a request: the browser's own flow, an error, or a credential to build. */
export type PasskeyResultJson =
  | { kind: 'native' }
  /**
   * A conditional request WeldPass offers in its inline menu: start the
   * browser's own one alongside and take whichever answers first. Another
   * result for the same request follows when the person picks in the menu.
   */
  | { kind: 'race' }
  | { kind: 'error'; name: PasskeyErrorName }
  | {
      kind: 'assertion';
      id: string;
      clientDataJSON: string;
      authenticatorData: string;
      signature: string;
      userHandle: string;
    }
  | {
      kind: 'attestation';
      id: string;
      clientDataJSON: string;
      attestationObject: string;
      authenticatorData: string;
      publicKey: string;
      publicKeyAlgorithm: number;
      transports: string[];
    };

/** Page script ↔ content script, over `window.postMessage` in the same window. */
export const PAGE_SOURCE = 'weldpass-passkey-page';
export const CONTENT_SOURCE = 'weldpass-passkey-content';

/**
 * How long the content script waits for the worker to say whether WeldPass
 * answers a request (the worker asks the WeldSuite server first). Then the
 * browser takes it: a slow or unreachable server must never hold up a
 * sign-in on a site, passkeys from elsewhere included.
 */
export const PASSKEY_START_TIMEOUT_MS = 3000;

export type PageToContent =
  /** The page script arrived after the content script (an update injecting into open tabs): say ready again. */
  | { source: typeof PAGE_SOURCE; type: 'hello' }
  | { source: typeof PAGE_SOURCE; type: 'request'; id: string; request: PasskeyRequestJson }
  | { source: typeof PAGE_SOURCE; type: 'abort'; id: string };

export type ContentToPage =
  /** The content script is there; `passkeys`: WeldPass answers passkey requests in this document. */
  | { source: typeof CONTENT_SOURCE; type: 'ready'; passkeys: boolean }
  | { source: typeof CONTENT_SOURCE; type: 'result'; id: string; result: PasskeyResultJson };

/** Credential extensions WeldPass can't answer: a request asking for one goes to the browser. */
export const UNSUPPORTED_EXTENSIONS = [
  'prf',
  'largeBlob',
  'hmacCreateSecret',
  'hmacGetSecret',
  'credBlob',
  'getCredBlob',
  'minPinLength',
  'payment',
] as const;

export const BASE64URL = /^[A-Za-z0-9_-]*$/;

export function toBase64url(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  const encoded = btoa(binary);
  // `=` only ever pads the end of base64.
  const padding = encoded.indexOf('=');
  return (padding === -1 ? encoded : encoded.slice(0, padding)).replace(/\+/g, '-').replace(/\//g, '_');
}

export function fromBase64url(text: string): Uint8Array {
  const padded = text.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (text.length % 4)) % 4);
  return Uint8Array.from(atob(padded), (char) => char.charCodeAt(0));
}
