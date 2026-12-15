import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldconnect/workflows/page';

export const Route = createFileRoute('/preview/weldconnect/workflows/')({
  component: PageComponent,
});
