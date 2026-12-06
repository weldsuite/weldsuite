/**
 * Mailboxes & domains: the WeldHost domains connected to WeldReach, with their
 * DNS health, and the mailboxes on them, with warmup progress and today's
 * sends against the current limit. No mailbox provider is available, so the
 * page creates nothing: it lists what the workspace has, deletes a mailbox
 * and disconnects a domain without mailboxes (`reach_mailboxes:delete`).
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
