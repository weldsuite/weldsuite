/**
 * WeldPass passkeys (ADR PASS-013): what the browser extension sends when it
 * saves a passkey or signs in with one, and what the server answers.
 *
 * The server makes each passkey's key pair, keeps the private key sealed in
 * `weldpass_passkeys` and signs; nothing here ever carries the key. Binary
 * values (credential ids, user handles, `clientDataJSON`, authenticator data,
 * signatures) travel as base64url without padding.
 *
 * Routes, all under `/api/weldpass` and behind `passwords:use` plus the vault
 * role:
 *
 * - `GET /passkeys/match?url=`: the passkeys whose RP id is the page's host
 *   or a parent of it (never a public suffix), across the caller's vaults.
 * - `POST /vaults/:vaultId/passkeys` (editor): save a new passkey on a login,
 *   or on a new login. Answers 201 with {@link weldpassSavedPasskeySchema}.
 * - `POST /vaults/:vaultId/items/:itemId/passkeys/:passkeyId/assert`
 *   (viewer): sign a sign-in. Answers {@link weldpassPasskeyAssertionSchema}.
 * - `DELETE /vaults/:vaultId/items/:itemId/passkeys/:passkeyId` (editor): 204.
 *
 * Errors beside the usual ones:
 *
 * - `403 REVERIFICATION_REQUIRED`, `details: { level, afterMinutes }`: the
 *   site requires user verification and the session last confirmed at WeldID
 *   longer ago than {@link PASSKEY_VERIFICATION_WINDOW_MINUTES}. The extension
 *   has the person confirm (`prompt=login`) and sends the request again.
 * - `409 PASSKEY_EXISTS`: `excludeCredentialIds` names a passkey the caller
 *   already has.
 * - `400`: `clientDataJSON` isn't for this ceremony, or its origin isn't
 *   inside the RP id.
 */

import { z } from 'zod';

import { weldpassPasskeySchema } from './weldpass-passwords';

export { weldpassPasskeySchema };
export type WeldPassPasskey = z.infer<typeof weldpassPasskeySchema>;

/** How recent a WeldID confirmation must be for the server to claim user verification (12 hours). */
export const PASSKEY_VERIFICATION_WINDOW_MINUTES = 720;

/** COSE algorithm `ES256` (ECDSA on P-256 with SHA-256), the only one WeldPass makes. */
export const PASSKEY_ALGORITHM_ES256 = -7;

/** WebAuthn caps a user handle at 64 bytes: 86 base64url characters. */
export const MAX_USER_HANDLE_B64 = 86;
/** Credential ids from other authenticators can be long; WeldPass's own are 16 bytes. */
export const MAX_CREDENTIAL_ID_B64 = 1366;
export const MAX_CLIENT_DATA_B64 = 8192;
export const MAX_PASSKEY_NAME = 255;
export const MAX_EXCLUDED_CREDENTIALS = 100;

export const BASE64URL_PATTERN = /^[A-Za-z0-9_-]*$/;

const base64url = (max: number) => z.string().min(1).max(max).regex(BASE64URL_PATTERN, 'Not base64url');

/** A WebAuthn RP id: a lower-case host name, no scheme, port or path. */
export const rpIdSchema = z
  .string()
  .min(1)
  .max(253)
  .regex(/^[a-z0-9.-]+$/, 'Not a host name');

export const userVerificationSchema = z.enum(['required', 'preferred', 'discouraged']);
export type PasskeyUserVerification = z.infer<typeof userVerificationSchema>;

/** `POST /vaults/:vaultId/passkeys`: exactly one of `itemId` and `newLogin`. */
export const savePasskeySchema = z
  .object({
    /** The login in this vault the passkey hangs on. */
    itemId: z.string().min(1).max(30).optional(),
    /** Or a new login: its username is `user.name`, it has no password. */
    newLogin: z
      .object({
        title: z.string().trim().min(1).max(200),
        url: z.string().trim().max(2048),
      })
      .optional(),
    rp: z.object({
      id: rpIdSchema,
      name: z.string().max(MAX_PASSKEY_NAME).optional(),
    }),
    user: z.object({
      id: base64url(MAX_USER_HANDLE_B64),
      name: z.string().max(MAX_PASSKEY_NAME),
      displayName: z.string().max(MAX_PASSKEY_NAME).optional(),
    }),
    /** Built by the extension: type `webauthn.create`, the frame's origin. */
    clientDataJSON: base64url(MAX_CLIENT_DATA_B64),
    userVerification: userVerificationSchema.default('preferred'),
    /** The site's `excludeCredentials`: any of the caller's own is a 409. */
    excludeCredentialIds: z.array(base64url(MAX_CREDENTIAL_ID_B64)).max(MAX_EXCLUDED_CREDENTIALS).default([]),
  })
  .refine((body) => (body.itemId === undefined) !== (body.newLogin === undefined), {
    message: 'Give either itemId or newLogin',
    path: ['itemId'],
  });
export type SavePasskeyInput = z.input<typeof savePasskeySchema>;

/** `POST …/passkeys/:passkeyId/assert`. */
export const assertPasskeySchema = z.object({
  /** Built by the extension: type `webauthn.get`, the frame's origin. */
  clientDataJSON: base64url(MAX_CLIENT_DATA_B64),
  userVerification: userVerificationSchema.default('preferred'),
});
export type AssertPasskeyInput = z.input<typeof assertPasskeySchema>;

/** One passkey `GET /passkeys/match` offers, with the title of its login. */
export const weldpassPasskeyMatchSchema = weldpassPasskeySchema.extend({
  itemTitle: z.string(),
});
export type WeldPassPasskeyMatch = z.infer<typeof weldpassPasskeyMatchSchema>;

/** What saving a passkey answers: enough for the extension to build the page's `PublicKeyCredential`. */
export const weldpassSavedPasskeySchema = z.object({
  passkey: weldpassPasskeySchema,
  credentialId: z.string(),
  /** CBOR `{ fmt: "none", attStmt: {}, authData }`. */
  attestationObject: z.string(),
  authenticatorData: z.string(),
  /** SubjectPublicKeyInfo, DER. */
  publicKey: z.string(),
  publicKeyAlgorithm: z.number().int(),
  transports: z.array(z.string()),
  userVerified: z.boolean(),
});
export type WeldPassSavedPasskey = z.infer<typeof weldpassSavedPasskeySchema>;

/** What a sign-in answers: the page's `AuthenticatorAssertionResponse`. */
export const weldpassPasskeyAssertionSchema = z.object({
  credentialId: z.string(),
  authenticatorData: z.string(),
  /** ECDSA, DER. */
  signature: z.string(),
  userHandle: z.string(),
  userVerified: z.boolean(),
});
export type WeldPassPasskeyAssertion = z.infer<typeof weldpassPasskeyAssertionSchema>;
