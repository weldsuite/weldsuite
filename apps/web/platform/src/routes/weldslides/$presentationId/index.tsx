import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldslides/deck/page';
import { DeckSkeleton } from '@/app/weldslides/deck/deck-skeleton';

export const Route = createFileRoute('/weldslides/$presentationId/')({
  component: PageComponent,
  // A deck-shaped placeholder instead of the generic dashboard skeleton.
  pendingComponent: DeckSkeleton,
});
