import { createFileRoute, redirect } from '@tanstack/react-router';
import { validateMessageSearch } from '@/app/weldchat/lib/message-search';

// The address group DMs had: links to it open the conversation's own.
export const Route = createFileRoute('/weldchat/dm/group/$channelId')({
  validateSearch: validateMessageSearch,
  beforeLoad: ({ params, search }) => {
    throw redirect({ to: '/weldchat/$channelId', params, search, replace: true });
  },
});
