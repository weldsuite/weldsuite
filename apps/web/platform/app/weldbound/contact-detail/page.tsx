import { useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from '@tanstack/react-router';
import { ExternalLink, Plus, Trash2, UserX } from 'lucide-react';
import { toast } from 'sonner';
import type {
  BoundConsentAction,
  BoundContactSend,
  BoundSendStatus,
  BoundSubscription,
} from '@weldsuite/app-api-client/schemas/bound';
import { useCan } from '@weldsuite/permissions/react';
import { Button } from '@weldsuite/ui/components/button';
import { ConfirmDialog } from '@weldsuite/ui/components/confirm-dialog';
import { EmptyState } from '@weldsuite/ui/components/empty-state';
import { ErrorState } from '@weldsuite/ui/components/error-banner';
import { FieldGrid } from '@weldsuite/ui/components/field-grid';
import { DetailHeader, DetailPage } from '@weldsuite/ui/components/page-layout';
import { BoundContactDetailSkeleton } from '@/app/weldbound/skeletons';
import { SectionCard } from '@weldsuite/ui/components/section-card';
import { SoftBadge, type SoftTone } from '@weldsuite/ui/components/soft-badge';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@weldsuite/ui/components/table';
import {
  useBoundContact,
  useBoundTopics,
  useEraseBoundContact,
  useRemoveBoundSubscription,
} from '@/hooks/queries/use-bound-queries';
import { useI18n } from '@/lib/i18n/provider';
import { Link as CompatLink } from '@/lib/router';
import { SubscriptionStatusBadge } from '../components/subscription-status-badge';
import { boundErrorMessage, fill, isNotFoundError, useBoundFormat } from '../lib/format';
import { AddSubscriptionDialog } from './add-subscription-dialog';

const SEND_TONES: Record<BoundSendStatus, SoftTone> = {
  queued: 'neutral',
  submitting: 'neutral',
  submitted: 'neutral',
  delivered: 'success',
  deferred: 'warning',
  bounced: 'danger',
  failed: 'danger',
  skipped: 'neutral',
  unknown: 'neutral',
};

const CONSENT_TONES: Record<BoundConsentAction, SoftTone> = {
  requested: 'warning',
  confirmed: 'success',
  subscribed: 'success',
  unsubscribed: 'neutral',
  cleaned: 'danger',
  complained: 'danger',
  erased: 'danger',
};

/**
 * One contact: subscriptions per topic, the consent log, recent emails, and
 * the destructive erase. The consent log is the proof that this person agreed
 * to hear from you, so every change shows up in it.
 */
export default function WeldBoundContactDetailPage() {
  const { t } = useI18n();
  const td = t.weldbound.contacts.detail;
  const format = useBoundFormat();
  const navigate = useNavigate();
  const { personId } = useParams({ from: '/weldbound/contacts/$personId' });
  const canRead = useCan('bound_contacts:read');
  const canUpdate = useCan('bound_contacts:update');
  const canDelete = useCan('bound_contacts:delete');

  const contact = useBoundContact(personId);
  const topics = useBoundTopics();
  const unsubscribe = useRemoveBoundSubscription();
  const erase = useEraseBoundContact();
  const [addOpen, setAddOpen] = useState(false);
  const [toUnsubscribe, setToUnsubscribe] = useState<BoundSubscription | null>(null);
  const [eraseOpen, setEraseOpen] = useState(false);

  const topicNames = useMemo(() => new Map((topics.data ?? []).map((topic) => [topic.id, topic.name])), [topics.data]);
  const topicName = (id: string | null) => (id === null ? td.consent.allTopics : (topicNames.get(id) ?? t.weldbound.contacts.unknownTopic));

  const availableTopics = useMemo(() => {
    const taken = new Set(
      (contact.data?.subscriptions ?? [])
        .filter((subscription) => subscription.status === 'subscribed' || subscription.status === 'pending')
        .map((subscription) => subscription.topicId),
    );
    return (topics.data ?? []).filter((topic) => !topic.archivedAt && !taken.has(topic.id));
  }, [contact.data, topics.data]);

  const goBack = () => void navigate({ to: '/weldbound/contacts' });

  if (!canRead) {
    return <EmptyState title={t.weldbound.noAccess} className="h-full" />;
  }
  if (contact.isPending) return <BoundContactDetailSkeleton />;
  if (contact.isError) {
    if (isNotFoundError(contact.error)) {
      return (
        <EmptyState
          title={td.notFound}
          className="h-full"
          action={
            <Button asChild variant="outline" size="sm">
              <Link to="/weldbound/contacts">{td.back}</Link>
            </Button>
          }
        />
      );
    }
    return <ErrorState message={td.loadFailed} onRetry={() => void contact.refetch()} />;
  }

  const data = contact.data;
  const name = data.name.trim() || data.email;

  const confirmUnsubscribe = async () => {
    if (!toUnsubscribe) return;
    try {
      await unsubscribe.mutateAsync({ personId, topicId: toUnsubscribe.topicId });
      toast.success(td.subscriptions.unsubscribed);
    } catch (error) {
      toast.error(boundErrorMessage(error, t.common.labels.error));
    }
    setToUnsubscribe(null);
  };

  const confirmErase = async () => {
    try {
      await erase.mutateAsync(personId);
      toast.success(td.erase.erased);
      setEraseOpen(false);
      goBack();
    } catch (error) {
      toast.error(boundErrorMessage(error, t.common.labels.error));
      setEraseOpen(false);
    }
  };

  return (
    <DetailPage>
      <DetailHeader
        onBack={goBack}
        backLabel={td.back}
        title={name}
        subtitle={name === data.email ? undefined : data.email}
        badges={data.inCrm ? <SoftBadge tone="neutral">{t.weldbound.contacts.inCrm}</SoftBadge> : undefined}
        actions={
          canUpdate ? (
            <Button size="sm" onClick={() => setAddOpen(true)}>
              <Plus className="mr-1.5 h-4 w-4" />
              {td.subscriptions.add}
            </Button>
          ) : undefined
        }
      />

      <SectionCard title={td.crm.title} contentClassName="flex flex-wrap items-center justify-between gap-3">
        <FieldGrid
          className="min-w-0 flex-1"
          fields={[
            { label: td.email, value: data.email },
            { label: td.lastOpened, value: format.date(data.lastOpenedAt) || t.weldbound.contacts.never },
            { label: td.lastClicked, value: format.date(data.lastClickedAt) || t.weldbound.contacts.never },
          ]}
        />
        <div className="flex flex-col items-start gap-2">
          <p className="text-sm text-muted-foreground">{data.inCrm ? td.crm.inCrm : td.crm.notInCrm}</p>
          {data.inCrm && (
            <Button asChild variant="outline" size="sm">
              <CompatLink href={`/weldcrm/people?stack=person:${encodeURIComponent(data.personId)}:panel`}>
                <ExternalLink className="mr-1.5 h-4 w-4" />
                {td.crm.open}
              </CompatLink>
            </Button>
          )}
        </div>
      </SectionCard>

      <SectionCard title={td.subscriptions.title} description={td.subscriptions.description}>
        {data.subscriptions.length === 0 ? (
          <p className="text-sm text-muted-foreground">{td.subscriptions.empty}</p>
        ) : (
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{td.subscriptions.columns.topic}</TableHead>
                  <TableHead>{td.subscriptions.columns.status}</TableHead>
                  <TableHead>{td.subscriptions.columns.source}</TableHead>
                  <TableHead>{td.subscriptions.columns.since}</TableHead>
                  {canUpdate && (
                    <TableHead className="w-32">
                      <span className="sr-only">{td.subscriptions.unsubscribe}</span>
                    </TableHead>
                  )}
                </TableRow>
              </TableHeader>
              <TableBody>
                {data.subscriptions.map((subscription) => {
                  const active = subscription.status === 'subscribed' || subscription.status === 'pending';
                  return (
                    <TableRow key={subscription.id}>
                      <TableCell className="font-medium">{topicName(subscription.topicId)}</TableCell>
                      <TableCell>
                        <SubscriptionStatusBadge status={subscription.status} />
                      </TableCell>
                      <TableCell>{t.weldbound.contacts.sources[subscription.source]}</TableCell>
                      <TableCell className="whitespace-nowrap tabular-nums">
                        {format.date(subscription.confirmedAt ?? subscription.requestedAt)}
                      </TableCell>
                      {canUpdate && (
                        <TableCell className="text-right">
                          {active && (
                            <Button variant="outline" size="sm" onClick={() => setToUnsubscribe(subscription)}>
                              <UserX className="mr-1.5 h-4 w-4" />
                              {td.subscriptions.unsubscribe}
                            </Button>
                          )}
                        </TableCell>
                      )}
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </div>
        )}
      </SectionCard>

      <SectionCard title={td.consent.title} description={td.consent.description}>
        {data.consentEvents.length === 0 ? (
          <p className="text-sm text-muted-foreground">{td.consent.empty}</p>
        ) : (
          <ol className="space-y-4 border-s ps-5">
            {data.consentEvents.map((event) => (
              <li key={event.id} className="relative">
                <span
                  aria-hidden
                  className="absolute -start-[1.65rem] top-1.5 h-2.5 w-2.5 rounded-full border-2 border-background bg-muted-foreground"
                />
                <div className="flex flex-wrap items-center gap-2">
                  <SoftBadge tone={CONSENT_TONES[event.action]}>{td.consent.actions[event.action]}</SoftBadge>
                  <span className="text-sm font-medium">{topicName(event.topicId)}</span>
                </div>
                <p className="mt-1 text-sm text-muted-foreground">
                  <time dateTime={event.createdAt}>{format.dateTime(event.createdAt)}</time>
                  {' · '}
                  {fill(td.consent.by, { actor: td.consent.actors[event.actorType] })}
                  {' · '}
                  {fill(td.consent.via, { source: t.weldbound.contacts.sources[event.source] })}
                </p>
              </li>
            ))}
          </ol>
        )}
      </SectionCard>

      <SectionCard title={td.sends.title} description={td.sends.description}>
        {data.recentSends.length === 0 ? (
          <p className="text-sm text-muted-foreground">{td.sends.empty}</p>
        ) : (
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{td.sends.columns.campaign}</TableHead>
                  <TableHead>{td.sends.columns.status}</TableHead>
                  <TableHead>{td.sends.columns.sent}</TableHead>
                  <TableHead>{td.sends.columns.opened}</TableHead>
                  <TableHead>{td.sends.columns.clicked}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {data.recentSends.map((send: BoundContactSend) => (
                  <TableRow key={send.id}>
                    <TableCell className="font-medium">
                      <Link
                        to="/weldbound/campaigns/$campaignId"
                        params={{ campaignId: send.campaignId }}
                        className="hover:underline"
                      >
                        {send.campaignName}
                      </Link>
                    </TableCell>
                    <TableCell>
                      <SoftBadge tone={SEND_TONES[send.status]}>{td.sends.statuses[send.status]}</SoftBadge>
                    </TableCell>
                    <TableCell className="whitespace-nowrap tabular-nums">
                      {format.date(send.submittedAt ?? send.createdAt)}
                    </TableCell>
                    <TableCell className="whitespace-nowrap tabular-nums">{format.date(send.firstOpenedAt)}</TableCell>
                    <TableCell className="whitespace-nowrap tabular-nums">{format.date(send.firstClickedAt)}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}
      </SectionCard>

      {canDelete && (
        <SectionCard title={td.erase.title} description={td.erase.description}>
          <Button variant="destructive" size="sm" onClick={() => setEraseOpen(true)}>
            <Trash2 className="mr-1.5 h-4 w-4" />
            {td.erase.button}
          </Button>
        </SectionCard>
      )}

      <AddSubscriptionDialog
        open={addOpen}
        onOpenChange={setAddOpen}
        personId={personId}
        availableTopics={availableTopics}
      />

      <ConfirmDialog
        open={toUnsubscribe !== null}
        onOpenChange={(open) => {
          if (!open) setToUnsubscribe(null);
        }}
        title={fill(td.subscriptions.unsubscribeTitle, { topic: toUnsubscribe ? topicName(toUnsubscribe.topicId) : '' })}
        description={td.subscriptions.unsubscribeDescription}
        confirmLabel={td.subscriptions.unsubscribe}
        variant="destructive"
        loading={unsubscribe.isPending}
        onConfirm={confirmUnsubscribe}
      />

      <ConfirmDialog
        open={eraseOpen}
        onOpenChange={setEraseOpen}
        title={fill(td.erase.confirmTitle, { email: data.email })}
        description={td.erase.confirmDescription}
        confirmLabel={td.erase.confirm}
        variant="destructive"
        loading={erase.isPending}
        onConfirm={confirmErase}
      />
    </DetailPage>
  );
}
