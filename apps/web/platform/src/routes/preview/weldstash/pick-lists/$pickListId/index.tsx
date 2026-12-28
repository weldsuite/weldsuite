import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldstash/pick-lists/[pickListId]/page';

export const Route = createFileRoute('/preview/weldstash/pick-lists/$pickListId/')({
  component: PageComponent,
});
