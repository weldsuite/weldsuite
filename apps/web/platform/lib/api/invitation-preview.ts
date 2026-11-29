/**
 * `GET /public/invitations/:token`: what an invitation link shows before the
 * invitee signs in (the workspace, who invited, the role, the invited
 * address, whether it is still open). No session: the invitation id in the
 * link is the credential. Only invitations WeldSuite keeps (membership mode,
 * WeldID) have one; anything else answers 404.
 */

import {
  invitationPreviewSchema,
  type InvitationPreview,
} from '@weldsuite/app-api-client/schemas/invitations';
import { getAppApiUrl } from '@/lib/api/public-env';

export type { InvitationPreview };

/** The preview; null when there is no such invitation. Throws when it can't be read. */
export async function fetchInvitationPreview(token: string): Promise<InvitationPreview | null> {
  const response = await fetch(`${getAppApiUrl()}/public/invitations/${encodeURIComponent(token)}`, {
    headers: { Accept: 'application/json' },
    credentials: 'omit',
  });
  if (response.status === 404) return null;
  if (!response.ok) throw new Error(`Invitation preview failed (${response.status})`);
  const body = (await response.json()) as { data?: unknown };
  const parsed = invitationPreviewSchema.safeParse(body?.data);
  if (!parsed.success) throw new Error('Invitation preview: unexpected answer');
  return parsed.data;
}
