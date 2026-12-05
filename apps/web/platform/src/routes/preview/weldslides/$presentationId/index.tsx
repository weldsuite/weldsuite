import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldslides/deck/page';
import { DeckSkeleton } from '@/app/weldslides/deck/deck-skeleton';

export const Route = createFileRoute('/preview/weldslides/$presentationId/')({
  component: PageComponent,
  pendingComponent: DeckSkeleton,
});
