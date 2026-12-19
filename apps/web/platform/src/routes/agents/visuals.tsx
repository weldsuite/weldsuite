import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/agents/visuals/page';
import { AgentVisualsSkeleton } from '@/app/agents/skeletons';

export const Route = createFileRoute('/agents/visuals')({ component: PageComponent,
  pendingComponent: AgentVisualsSkeleton,
});
