import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/welcome/page';
import { WelcomeSkeleton } from '@/app/onboarding/skeletons';

export const Route = createFileRoute('/welcome/')({
  component: PageComponent,
  pendingComponent: WelcomeSkeleton,
});
