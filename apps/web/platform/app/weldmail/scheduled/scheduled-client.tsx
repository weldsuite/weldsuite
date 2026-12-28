import { useState } from 'react';
import { useBreadcrumbs } from '@/contexts/breadcrumb-context';
import {
  Clock,
  Calendar,
  Check,
  Loader2,
  Send,
  Trash,
} from 'lucide-react';
import { Button } from '@weldsuite/ui/components/button';
import { Card, CardContent } from '@weldsuite/ui/components/card';
import { ErrorState } from '@weldsuite/ui/components/error-banner';
import { Avatar, AvatarFallback } from '@weldsuite/ui/components/avatar';
import { formatDistanceToNow } from 'date-fns';
import { formatLocalized } from '@/lib/i18n/date-locale';
import { toast } from 'sonner';
import { cn } from '@/lib/utils';
import { mailApi } from '../lib/api-client';
import { useNotifySendError } from '../lib/use-notify-send-error';
import { useCancelScheduledEmail } from '../components/cancel-scheduled-dialog';
import { useScheduledEmails } from '@/hooks/queries/use-mail-queries';
import { useQueryClient } from '@tanstack/react-query';
import { useI18n } from '@/lib/i18n/provider';
import { MailScheduledSkeleton } from '../skeletons';

interface ScheduledEmail {
  id: string;
  accountId: string;
  to: Array<{ email: string; name?: string }> | string[];
  subject: string;
  preview?: string;
  scheduledFor: string;
  sendStatus: string;
  createdAt: string;
}

export function ScheduledClient() {
  const { t } = useI18n();
  const notifySendError = useNotifySendError();
  useBreadcrumbs([
    { label: t.mail.inboxPage.mailBreadcrumb, href: '/weldmail' },
    { label: t.mail.scheduled.title }
  ]);

  const { data, isLoading, isError, refetch } = useScheduledEmails();
  const qc = useQueryClient();

  const scheduledEmails: ScheduledEmail[] = (data?.data || []) as ScheduledEmail[];
  // The emails being sent, so a second click can't send one again.
  const [sendingIds, setSendingIds] = useState<ReadonlySet<string>>(() => new Set());
  // An email sent from here keeps its place until the page is left. Otherwise the
  // next one moves up under the mouse, and one more click sends that one too.
  const [sentEmails, setSentEmails] = useState<ScheduledEmail[]>([]);
  const sentIds = new Set(sentEmails.map((email) => email.id));
  const waitingEmails = scheduledEmails.filter((email) => !sentIds.has(email.id));
  const shownEmails = [...waitingEmails, ...sentEmails].sort(
    (a, b) => new Date(a.scheduledFor).getTime() - new Date(b.scheduledFor).getTime() || a.id.localeCompare(b.id),
  );

  const handleSendNow = async (email: ScheduledEmail) => {
    if (sendingIds.has(email.id)) return;
    setSendingIds((prev) => new Set(prev).add(email.id));
    try {
      const result = await mailApi.scheduled.sendNow(email.id);
      if (result.success) {
        setSentEmails((prev) => [...prev, email]);
        toast.success(t.mail.scheduled.emailSentImmediately);
        qc.invalidateQueries({ queryKey: ['mail'] });
      } else {
        notifySendError(result, t.mail.scheduled.failedToSend);
      }
    } catch {
      toast.error(t.mail.scheduled.failedToSend);
    } finally {
      setSendingIds((prev) => {
        const next = new Set(prev);
        next.delete(email.id);
        return next;
      });
    }
  };

  // Cancelling asks first and puts the mail back in Drafts.
  const cancelScheduled = useCancelScheduledEmail();

  const getRecipients = (to: ScheduledEmail['to']): string => {
    if (!to || !Array.isArray(to)) return t.mail.shared.unknown;
    return to.map((t) => (typeof t === 'string' ? t : t.email)).join(', ');
  };

  const getStatusColor = (scheduledFor: string) => {
    const hoursUntil = (new Date(scheduledFor).getTime() - Date.now()) / (1000 * 60 * 60);
    if (hoursUntil < 1) return 'text-red-500 dark:text-red-400';
    if (hoursUntil < 24) return 'text-yellow-500 dark:text-yellow-400';
    return 'text-green-500 dark:text-green-400';
  };

  const isToday = (email: ScheduledEmail) =>
    new Date(email.scheduledFor).toDateString() === new Date().toDateString();
  const upcomingToday = shownEmails.filter(isToday);
  const upcomingLater = shownEmails.filter((email) => !isToday(email));

  if (isLoading) return <MailScheduledSkeleton />;

  // Never "0 emails" when the list could not be loaded: they are still going out.
  if (isError && !data) {
    return (
      <div className="p-6 max-w-6xl mx-auto">
        <ErrorState onRetry={() => void refetch()} />
      </div>
    );
  }

  const renderEmailCard = (email: ScheduledEmail, showDate: boolean) => {
    const isSending = sendingIds.has(email.id);
    const isSent = sentIds.has(email.id);
    return (
      <Card key={email.id} className={cn(isSent && 'opacity-60')}>
        <CardContent className="p-4">
          <div className="flex items-start justify-between">
            <div className="flex items-start gap-3 flex-1">
              <Avatar className="h-8 w-8">
                <AvatarFallback>
                  <Send className="h-4 w-4" />
                </AvatarFallback>
              </Avatar>
              <div className="flex-1">
                <p className="font-medium">{email.subject || t.mail.shared.noSubject}</p>
                <p className="text-sm text-muted-foreground mb-2">
                  {t.mail.shared.toPrefix} {getRecipients(email.to)}
                </p>
                {email.preview && (
                  <p className="text-sm text-muted-foreground line-clamp-1">
                    {email.preview}
                  </p>
                )}
                <div className="flex items-center gap-4 mt-3">
                  {showDate && (
                    <div className="flex items-center gap-1 text-sm tabular-nums">
                      <Calendar className="h-3 w-3 text-muted-foreground" />
                      <span>{formatLocalized(new Date(email.scheduledFor), 'PPP')}</span>
                    </div>
                  )}
                  <div className={cn("flex items-center gap-1 text-sm tabular-nums", getStatusColor(email.scheduledFor))}>
                    <Clock className="h-3 w-3" />
                    <span>{formatLocalized(new Date(email.scheduledFor), 'p')}</span>
                    <span className="text-muted-foreground">
                      ({formatDistanceToNow(new Date(email.scheduledFor), { addSuffix: true })})
                    </span>
                  </div>
                </div>
              </div>
            </div>
            {isSent ? (
              <p role="status" className="flex h-8 items-center gap-1 text-sm text-muted-foreground">
                <Check className="h-4 w-4" />
                {t.mail.scheduled.sent}
              </p>
            ) : (
              <div className="flex items-center gap-2">
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => void handleSendNow(email)}
                  disabled={isSending}
                  title={isSending ? t.mail.scheduled.sending : t.mail.scheduled.sendNow}
                  aria-label={isSending ? t.mail.scheduled.sending : t.mail.scheduled.sendNow}
                >
                  {isSending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => cancelScheduled.requestCancel(email.accountId, email.id)}
                  disabled={isSending}
                  title={t.mail.scheduled.cancel}
                  aria-label={t.mail.scheduled.cancel}
                >
                  <Trash className="h-4 w-4" />
                </Button>
              </div>
            )}
          </div>
        </CardContent>
      </Card>
    );
  };

  return (
    <div className="w-full p-6 max-w-6xl mx-auto">
      {/* Header */}
      <div className="mb-6">
        <h1 className="text-2xl font-bold flex items-center gap-2">
          <Clock className="h-6 w-6 text-primary" />
          {t.mail.scheduled.scheduledEmails}
        </h1>
        <p className="text-muted-foreground mt-1">
          {t.mail.scheduled.scheduledEmailsDescription}
        </p>
      </div>

      {/* Stats */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4 mb-6">
        <Card>
          <CardContent className="p-4">
            <div className="flex items-center justify-between">
              <div>
                <p className="text-sm text-muted-foreground">{t.mail.scheduled.totalScheduled}</p>
                <p className="text-2xl font-bold">{waitingEmails.length}</p>
              </div>
              <Send className="h-8 w-8 text-primary opacity-20" />
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <div className="flex items-center justify-between">
              <div>
                <p className="text-sm text-muted-foreground">{t.mail.scheduled.today}</p>
                <p className="text-2xl font-bold">{waitingEmails.filter(isToday).length}</p>
              </div>
              <Calendar className="h-8 w-8 text-yellow-500 dark:text-yellow-400 opacity-20" />
            </div>
          </CardContent>
        </Card>
      </div>

      {/* Today's Scheduled */}
      {upcomingToday.length > 0 && (
        <div className="mb-6">
          <h2 className="text-lg font-semibold mb-3">{t.mail.scheduled.sendingToday}</h2>
          <div className="space-y-3">
            {upcomingToday.map((email) => renderEmailCard(email, false))}
          </div>
        </div>
      )}

      {/* Upcoming Later */}
      {upcomingLater.length > 0 && (
        <div>
          <h2 className="text-lg font-semibold mb-3">{t.mail.scheduled.upcoming}</h2>
          <div className="space-y-3">
            {upcomingLater.map((email) => renderEmailCard(email, true))}
          </div>
        </div>
      )}

      {shownEmails.length === 0 && (
        <Card className="p-12">
          <div className="flex flex-col items-center justify-center text-muted-foreground">
            <Clock className="h-12 w-12 mb-4" />
            <p className="text-lg font-medium">{t.mail.scheduled.noScheduledEmails}</p>
            <p className="text-sm mt-2">{t.mail.scheduled.noScheduledEmailsDescription}</p>
          </div>
        </Card>
      )}
      {cancelScheduled.dialog}
    </div>
  );
}
