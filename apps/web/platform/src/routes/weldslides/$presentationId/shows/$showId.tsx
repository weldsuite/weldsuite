import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldslides/shows/page';

export const Route = createFileRoute('/weldslides/$presentationId/shows/$showId')({ component: PageComponent });
