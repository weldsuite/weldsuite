import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldcall/history/page';

export const Route = createFileRoute('/preview/weldcall/history/')({
  component: PageComponent,
});
