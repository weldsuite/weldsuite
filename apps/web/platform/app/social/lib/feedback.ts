import { toast } from 'sonner';
import type { SocialAccount } from '@weldsuite/app-api-client/domains/social';

/**
 * A failed request as a toast: what failed, in the user's language, with the
 * API's own message (`ApiError.message`) underneath when it has one.
 */
export function toastError(message: string, err?: unknown): void {
  const detail = err instanceof Error && err.message && err.message !== message ? err.message : undefined;
  toast.error(message, detail ? { description: detail } : undefined);
}

/** A pasted media link the library can show: an absolute http(s) URL. */
export function isMediaUrl(text: string): boolean {
  try {
    const url = new URL(text.trim());
    return (url.protocol === 'https:' || url.protocol === 'http:') && url.hostname !== '';
  } catch {
    return false;
  }
}

/** Whether WeldSocial publishes to the account, or only plans for it. */
export function isConnected(account: Pick<SocialAccount, 'metadata'>): boolean {
  return Boolean(account.metadata?.connectedAt);
}

/** The words for a code the server gave; what it doesn't know (a network's own words) stays as it is. */
export function wordsFor(codes: Readonly<Record<string, string>>, code: string): string {
  return Object.hasOwn(codes, code) ? codes[code] : code;
}
