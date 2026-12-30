/**
 * WeldID's letter avatar: the picture of an account that has none of its own,
 * a coloured square with one white letter. WeldID gives people only their own
 * (as their `picture` when they sign in) and WeldSuite stores none, so a
 * teammate's is worked out here, by WeldID's rule: the colour from the account
 * id, the letter from the name. Everyone then sees a person as that person sees
 * themselves. The rule is `crates/weldid-core/src/avatar.rs` in `weldsuite/weldid`;
 * a new drawing gets a new version in the path there.
 */

import { getRuntimeConfig } from '@/lib/runtime-config';

/** How many colours WeldID picks from. */
const COLORS = 12;

/** The first letter or digit, in uppercase when that is one character (`ß` stays `ß`). */
function firstLetter(text: string | null | undefined): string | undefined {
  const letter = /[\p{Alphabetic}\p{N}]/u.exec((text ?? '').normalize('NFC'))?.[0];
  if (!letter) return undefined;
  const upper = letter.toUpperCase();
  return [...upper].length === 1 ? upper : letter;
}

/** The URL of an account's letter avatar; undefined when sign-in is not WeldID's, or there is no letter to show. */
export async function letterAvatarUrl(userId: string, name?: string | null, email?: string | null): Promise<string | undefined> {
  const auth = getRuntimeConfig()?.auth;
  if (auth?.provider !== 'oidc' || auth.identityProvider !== 'weldid') return undefined;
  const letter = firstLetter(name) ?? firstLetter(email);
  if (!letter) return undefined;
  const digest = new DataView(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(userId)));
  const color = digest.getUint16(0) % COLORS;
  return new URL(`/avatars/v1/${color}-${letter.codePointAt(0)!.toString(16)}.svg`, auth.issuer).toString();
}
