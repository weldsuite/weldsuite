import { z } from 'zod';

// ============================================================================
// Invitations: /api/invitations (session only, no workspace needed).
//
//   GET  /:token  the invitation's details
//   POST /accept  link the caller to their invited member row
//
// And /public/invitations (no session): what the invitation link shows
// before the invitee signs in.
//
//   GET  /:token  the invitation's preview (membership mode: WeldSuite keeps it)
// ============================================================================

export const invitationDetailsSchema = z.object({
  /** The Clerk org id of the inviting workspace. */
  workspaceId: z.string(),
  workspaceName: z.string(),
  role: z.string(),
  inviteeEmail: z.string(),
  inviteeName: z.string(),
  isExpired: z.boolean(),
  isUsed: z.boolean(),
  expiresAt: z.string().optional(),
});

export type InvitationDetails = z.infer<typeof invitationDetailsSchema>;

/**
 * What accepting answers: the workspace joined, named both ways, like
 * creating one. Hand both ids to `workspaceRefOf` for the one the auth
 * provider switches on. Older backends answered the organization id as
 * `workspaceId` and neither of the others.
 */
export const acceptedInvitationSchema = z.object({
  /** `workspaces.id` (the organization id on older backends). */
  workspaceId: z.string(),
  /** The organization id (`workspaces.clerk_org_id`). */
  organizationId: z.string().optional(),
  workspaceName: z.string(),
  /** The workspace's slug, for its link; null when it has no workspace row. */
  workspaceSlug: z.string().nullish(),
  role: z.string(),
});

export type AcceptedInvitation = z.infer<typeof acceptedInvitationSchema>;

/** Where an invitation stands: `expired` once a pending one is past its date. */
export const invitationStatusSchema = z.enum(['pending', 'expired', 'accepted', 'revoked']);

export type InvitationStatus = z.infer<typeof invitationStatusSchema>;

/** `GET /public/invitations/:token`: the invitation link's preview, signed out. */
export const invitationPreviewSchema = z.object({
  status: invitationStatusSchema,
  workspaceName: z.string(),
  workspaceImageUrl: z.string().nullish(),
  /** The inviter's name, when their account has one. */
  inviterName: z.string().nullish(),
  role: z.enum(['admin', 'member', 'guest']),
  /** The address the invitation was sent to: the account that can accept it. */
  inviteeEmail: z.string(),
  expiresAt: z.string().nullish(),
});

export type InvitationPreview = z.infer<typeof invitationPreviewSchema>;
