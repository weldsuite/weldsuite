import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/auth/forgot-password/page';
import { AuthFormSkeleton } from '@/app/auth/skeletons';

export const Route = createFileRoute('/auth/forgot-password/')({
  component: PageComponent,
  pendingComponent: AuthFormSkeleton,
});
