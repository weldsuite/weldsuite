import { createFileRoute } from '@tanstack/react-router';
import CallRoomPage from '@/app/weldchat/call-room/page';
import { ChatCallRoomSkeleton } from '@/app/weldchat/skeletons';

export const Route = createFileRoute('/call-room')({
  component: CallRoomPage,
  pendingComponent: ChatCallRoomSkeleton,
});
