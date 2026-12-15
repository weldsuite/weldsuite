import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/settings/custom-objects/detail-page';

// WeldObjects' object builder, for its help screenshots (apps/web/docs/scripts/screenshots/weldobjects.mjs).
export const Route = createFileRoute('/preview/settings/custom-objects/$objectId')({
  component: PageComponent,
});
