import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldslides/view/page';

export const Route = createFileRoute('/weldslides/view/$presentationId')({ component: PageComponent });
