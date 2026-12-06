/**
 * "Marketing" on a WeldCRM person: the WeldBound topics the person is
 * subscribed to, with the status of each, and a link to their WeldBound
 * contact. Shown only when WeldBound is installed and offered in this edition
 * and the viewer may read marketing contacts. A person WeldBound does not know
 * (404) simply has no subscriptions.
 */

import { useMemo } from 'react';
import { Mail } from 'lucide-react';
import { useCan } from '@weldsuite/permissions/react';
import { useBoundContact, useBoundTopics } from '@/hooks/queries/use-bound-queries';
import { useAppAccess } from '@/hooks/use-app-access';
import { isModuleOffered } from '@/lib/edition';
import { useI18n } from '@/lib/i18n/provider';
import { Link } from '@/lib/router';
import { isNotFoundError } from '../lib/format';
import { SubscriptionStatusBadge } from './subscription-status-badge';

export function CrmMarketingCard({ personId }: Readonly<{ personId: string }>) {
  const { t } = useI18n();
  const tc = t.weldbound.crmPanel;
  const { isInstalled, isLoading } = useAppAccess('weldbound');
  const canRead = useCan('bound_contacts:read');
  const canReadTopics = useCan('bound_settings:read');
  const enabled = !isLoading && isInstalled && canRead && isModuleOffered('bound');
  const contact = useBoundContact(enabled ? personId : undefined);
  const topics = useBoundTopics(enabled && canReadTopics);

  const topicNames = useMemo(() => new Map((topics.data ?? []).map((topic) => [topic.id, topic.name])), [topics.data]);

  if (!enabled || contact.isPending) return null;

  const missing = isNotFoundError(contact.error);
  if (contact.isError && !missing) {
    return (
      <section className="mt-3 rounded-lg border bg-card p-3" aria-label={tc.title}>
        <p className="text-xs text-muted-foreground">{tc.loadFailed}</p>
      </section>
    );
  }

  const subscriptions = missing ? [] : (contact.data?.subscriptions ?? []);

  return (
    <section className="mt-3 space-y-3 rounded-lg border bg-card p-3" aria-label={tc.title} data-testid="bound-marketing-card">
      <div className="flex items-start justify-between gap-2">
        <h3 className="flex items-center gap-2 text-sm font-medium">
          <Mail className="size-4 text-muted-foreground" aria-hidden />
          {tc.title}
        </h3>
        {subscriptions.length > 0 && (
          <Link
            href={`/weldbound/contacts/${encodeURIComponent(personId)}`}
            className="shrink-0 text-xs font-medium underline underline-offset-4"
          >
            {tc.open}
          </Link>
        )}
      </div>
      {subscriptions.length === 0 ? (
        <p className="text-xs text-muted-foreground">{tc.empty}</p>
      ) : (
        <ul className="space-y-1.5">
          {subscriptions.map((subscription) => (
            <li key={subscription.id} className="flex items-center justify-between gap-2 text-sm">
              <span className="min-w-0 truncate">{topicNames.get(subscription.topicId) ?? tc.unknownTopic}</span>
              <SubscriptionStatusBadge status={subscription.status} />
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

