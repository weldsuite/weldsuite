/**
 * The bot check of sign-up with a new address: the browser finds the number
 * behind a hash (ALTCHA, no third party). The backend makes and checks the
 * challenge in `rust/crates/core-domain/src/altcha.rs`.
 */

export interface ProofOfWorkChallenge {
  algorithm: 'SHA-256';
  challenge: string;
  salt: string;
  signature: string;
  maxnumber: number;
}

/** Hashes worked out side by side; a longer row would hold up typing. */
const BATCH = 400;

async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

/** The solved challenge as the backend reads it: base64 of its JSON. */
export async function solveChallenge({ algorithm, challenge, salt, signature, maxnumber }: ProofOfWorkChallenge): Promise<string> {
  for (let start = 0; start <= maxnumber; start += BATCH) {
    const numbers = Array.from({ length: Math.min(BATCH, maxnumber - start + 1) }, (_, i) => start + i);
    const hashes = await Promise.all(numbers.map((number) => sha256Hex(`${salt}${number}`)));
    const at = hashes.indexOf(challenge);
    if (at !== -1) return btoa(JSON.stringify({ algorithm, challenge, number: numbers[at], salt, signature }));
  }
  throw new Error('The proof of work has no solution');
}
