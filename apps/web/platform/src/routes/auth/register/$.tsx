import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/auth/register/[[...sign-up]]/page';
import { AuthFormSkeleton } from '@/app/auth/skeletons';

export const Route = createFileRoute('/auth/register/$')({
  component: PageComponent,
  pendingComponent: AuthFormSkeleton,
});
