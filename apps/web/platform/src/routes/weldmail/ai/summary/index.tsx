import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldmail/ai/summary/page';
import { MailAiSummarySkeleton } from '@/app/weldmail/skeletons';

export const Route = createFileRoute('/weldmail/ai/summary/')({
  component: PageComponent,
  pendingComponent: MailAiSummarySkeleton,
});
