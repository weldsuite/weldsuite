import type { ChatChannel, ChatChannelMember } from '@/hooks/queries/use-weldchat-queries';

/** A channel row with the people of a DM or group DM other than the reader. */
export interface ChannelWithOthers extends ChatChannel {
  otherMembers?: ChatChannelMember[];
}

/**
 * `GET /channels/:id` lists every member of a chat, the reader included, where
 * the DM list says who the others are. Fills those in, so a DM is named the
 * same everywhere.
 */
export function withOtherMembers(channel: ChannelWithOthers, selfId: string | null | undefined): ChannelWithOthers {
  if (channel.otherMembers || !selfId || !Array.isArray(channel.members)) return channel;
  const members = channel.members as ChatChannelMember[];
  return { ...channel, otherMembers: members.filter((member) => member.userId && member.userId !== selfId) };
}

/** Who a group DM is with: "Ann, Bob". Its stored name lists whoever its starter invited, the reader included. */
export function groupDmName(channel: ChannelWithOthers | undefined, fallback: string): string {
  const names = (channel?.otherMembers ?? []).map((member) => member.name || member.email).filter(Boolean);
  return names.join(', ') || channel?.name || fallback;
}
