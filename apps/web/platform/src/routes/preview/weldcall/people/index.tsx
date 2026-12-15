import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldcall/people/page';

export const Route = createFileRoute('/preview/weldcall/people/')({
  component: PageComponent,
});
