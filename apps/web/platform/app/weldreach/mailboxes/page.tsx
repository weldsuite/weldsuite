/**
 * Mailboxes & domains: the mailboxes the workspace connected with their own
 * login, and the domains they are on, with today's sends against the current
 * limit. Connects a mailbox (`reach_mailboxes:create`), deletes one and
 * disconnects a domain without mailboxes (`reach_mailboxes:delete`).
 */

import { useTranslations } from '@weldsuite/i18n/client';
import { useReachBreadcrumbs } from '../components/page-kit';
import { DomainsSection } from './domains-section';
import { MailboxesSection } from './mailboxes-section';
import { DashboardPage } from '@weldsuite/ui/components/page-layout';

export default function ReachMailboxesPage() {
  const t = useTranslations();
  useReachBreadcrumbs({ label: t('reach.nav.mailboxes') });

  return (
    <DashboardPage title={t('reach.mailboxes.title')} description={t('reach.mailboxes.description')}>
      <DomainsSection />
      <MailboxesSection />
    </DashboardPage>
  );
}
