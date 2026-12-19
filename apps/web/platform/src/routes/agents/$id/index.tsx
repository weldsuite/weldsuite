import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/agents/[id]/page';
import { AgentChatPageSkeleton } from '@/app/agents/skeletons';

export const Route = createFileRoute('/agents/$id/')({
  component: PageComponent,
  pendingComponent: AgentChatPageSkeleton,
});
