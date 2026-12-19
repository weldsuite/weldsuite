import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/auth/reset-password/page';
import { AuthFormSkeleton } from '@/app/auth/skeletons';

export const Route = createFileRoute('/auth/reset-password/')({
  component: PageComponent,
  pendingComponent: AuthFormSkeleton,
});
