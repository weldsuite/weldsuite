import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldcall/page';

export const Route = createFileRoute('/preview/weldcall/')({
  component: PageComponent,
});
