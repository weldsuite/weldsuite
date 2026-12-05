import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldslides/presenter/page';

export const Route = createFileRoute('/weldslides/$presentationId/presenter')({ component: PageComponent });
