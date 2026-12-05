import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldslides/present/page';

export const Route = createFileRoute('/weldslides/$presentationId/present')({ component: PageComponent });
