'use client';

import { useTransition } from 'react';
import { useRouter } from '@/lib/navigation';
import { Sparkles } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@weldsuite/ui/components/button';
import { requestOutboundReview } from '@/actions/outbound-mail';
import { adminCopy } from '@/lib/i18n';

/** Ask the server for an AI review of the workspace's biggest template today. */
export function RequestReviewButton({ workspaceId, disabled }: Readonly<{ workspaceId: string; disabled?: boolean }>) {
  const t = adminCopy().outboundMail.review;
  const router = useRouter();
  const [isPending, startTransition] = useTransition();

  const run = () =>
    startTransition(async () => {
      const result = await requestOutboundReview(workspaceId);
      if (!result.ok) {
        toast.error(result.error);
        return;
      }
      if (result.data.queued) {
        toast.success(t.queued);
        router.refresh();
      } else {
        toast.info(t.nothing);
      }
    });

  return (
    <Button
      size="sm"
      variant="outline"
      disabled={disabled || isPending}
      onClick={run}
      title={disabled ? t.notConfigured : undefined}
    >
      <Sparkles className="h-4 w-4" />
      {isPending ? t.queuing : t.run}
    </Button>
  );
}
