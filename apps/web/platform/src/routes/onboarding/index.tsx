import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/onboarding/page';
import { OnboardingSkeleton } from '@/app/onboarding/skeletons';

export const Route = createFileRoute('/onboarding/')({
  component: PageComponent,
  pendingComponent: OnboardingSkeleton,
});
