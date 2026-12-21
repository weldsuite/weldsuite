import { isApiError } from '@weldsuite/api-client';
import { toast } from 'sonner';
import { getTranslations } from '@/lib/i18n';

/**
 * Tells the member why they can't get into a meeting whose "Who can join" is
 * "Invited only": the server answers its lookup, start and join with 403
 * `INVITE_ONLY`. Returns false, and says nothing, for any other failure.
 */
export function explainInviteOnly(err: unknown): boolean {
  if (!isApiError(err) || err.code !== 'INVITE_ONLY') return false;
  const copy = getTranslations('weldmeet').newMeetingPage;
  toast.error(copy.inviteOnly, { description: copy.inviteOnlyHint });
  return true;
}
