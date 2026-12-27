/**
 * One WeldReach campaign, laid out like a WeldCRM sequence (WeldConnect's
 * editor): one nav row with the Sequence, Prospects, Mailboxes, Schedule &
 * settings and Stats tabs on the left and the status, the sequence's Save and
 * Launch / Pause / Resume on the right; the campaign's name is in the breadcrumb.
 *
 * The API validates a launch (an active mailbox, a sender identity, steps and
 * prospects). When it refuses one, the page lists what is missing, each with a
 * link to where it is fixed.
 */

import { useState } from 'react';
import {
  BarChart3,
  CalendarClock,
  ListOrdered,
  Loader2,
  Mail,
  Pause,
  Play,
  Rocket,
  Users,
} from 'lucide-react';
import { Button } from '@weldsuite/ui/components/button';
import { useTranslations } from '@weldsuite/i18n/client';
import { usePermissions } from '@weldsuite/permissions/react';
import type { ReachCampaignDetail } from '@weldsuite/app-api-client/schemas/reach';
import { ConfirmDialog } from '@weldsuite/ui/components/confirm-dialog';
import { Link, useParams, useRouter, useSearchParams } from '@/lib/router';
import { apiErrorDetails } from '@/lib/partner/api-errors';
import { EditorWizardNav } from '@/components/editor-wizard-nav';
import {
  useLaunchReachCampaign,
  usePauseReachCampaign,
  useReachCampaign,
  useResumeReachCampaign,
} from '@/hooks/queries/use-reach-campaign-queries';
import { CampaignStatusBadge } from '@/app/weldreach/components/engage/badges';
import { useReachFormat } from '@/app/weldreach/components/engage/format';
import { errorMessage, useReachBreadcrumbs } from '@/app/weldreach/components/engage/kit';
import { MailboxesTab } from './components/mailboxes-tab';
import { ProspectsTab } from './components/prospects-tab';
import { SequenceTab } from './components/sequence-tab';
import { SettingsTab } from './components/settings-tab';
import { StatsTab } from './components/stats-tab';
import { TabBody } from '@weldsuite/ui/components/page-layout';
import { ErrorBanner } from '@weldsuite/ui/components/error-banner';
import { InfoBanner } from '@weldsuite/ui/components/info-banner';
import { ReachCampaignSkeleton } from '../../skeletons';

const TAB_IDS = ['sequence', 'prospects', 'mailboxes', 'settings', 'stats'] as const;
type TabId = (typeof TAB_IDS)[number];

function isTabId(value: string | null): value is TabId {
  return TAB_IDS.some((id) => id === value);
}

/** Why a campaign paused by itself, for the reasons reach-api records; anything else is shown as stored. */
const PAUSED_REASON_KEYS: Record<string, string> = {
  bounce_rate: 'reachEngage.campaign.pausedReasons.bounce_rate',
  mailbox_unhealthy: 'reachEngage.campaign.pausedReasons.mailbox_unhealthy',
  no_active_mailbox: 'reachEngage.campaign.pausedReasons.no_active_mailbox',
  billing: 'reachEngage.campaign.pausedReasons.billing',
  payment_failed: 'reachEngage.campaign.pausedReasons.billing',
  access_suspended: 'reachEngage.campaign.pausedReasons.access_suspended',
  kill_switch: 'reachEngage.campaign.pausedReasons.kill_switch',
  domain_expired: 'reachEngage.campaign.pausedReasons.domain_expired',
};

/** What reach-api can find missing at a launch (`details.problems`), and the page that fixes it. */
const LAUNCH_PROBLEMS = ['no_steps', 'no_prospects', 'no_active_mailbox', 'no_sender_identity'] as const;
type LaunchProblem = (typeof LAUNCH_PROBLEMS)[number];

const LAUNCH_PROBLEM_PATHS: Record<LaunchProblem, (basePath: string) => string> = {
  no_steps: (basePath) => basePath,
  no_prospects: (basePath) => `${basePath}?tab=prospects`,
  no_active_mailbox: (basePath) => `${basePath}?tab=mailboxes`,
  no_sender_identity: () => '/settings/apps/weldreach',
};

function launchProblemsOf(err: unknown): LaunchProblem[] {
  const problems = apiErrorDetails<{ problems?: unknown }>(err)?.problems;
  return Array.isArray(problems) ? LAUNCH_PROBLEMS.filter((problem) => problems.includes(problem)) : [];
}

export default function ReachCampaignPage() {
  const { campaignId } = useParams<{ campaignId: string }>();
  const { data: campaign, isLoading, error } = useReachCampaign(campaignId);

  const t = useTranslations();
  const router = useRouter();
  useReachBreadcrumbs(
    { label: t('reachEngage.campaigns.title'), href: '/weldreach/campaigns' },
    campaign && { label: campaign.name },
  );

  if (isLoading) return <ReachCampaignSkeleton />;
  if (!campaign) {
    return (
      <TabBody>
        <ErrorBanner error={errorMessage(error, t('reachEngage.campaign.loadFailed'))} />
        <Button variant="outline" size="sm" onClick={() => router.push('/weldreach/campaigns')}>
          {t('reachEngage.campaign.backToCampaigns')}
        </Button>
      </TabBody>
    );
  }

  return <CampaignDetail campaign={campaign} />;
}

function CampaignDetail({ campaign }: Readonly<{ campaign: ReachCampaignDetail }>) {
  const t = useTranslations();
  const format = useReachFormat();
  const { can } = usePermissions();
  const searchParams = useSearchParams();

  // The tabs are links (`?tab=`), so the address is the only source of the open tab.
  const requestedTab = searchParams.get('tab');
  const tab: TabId = isTabId(requestedTab) ? requestedTab : 'sequence';
  const [failure, setFailure] = useState<string | null>(null);
  const [launchProblems, setLaunchProblems] = useState<LaunchProblem[]>([]);
  const [confirmingLaunch, setConfirmingLaunch] = useState(false);
  // The Sequence tab puts its Save / Discard here, next to Launch, as WeldConnect's editor does.
  const [actionsTarget, setActionsTarget] = useState<HTMLDivElement | null>(null);

  const launch = useLaunchReachCampaign(campaign.id);
  const pause = usePauseReachCampaign(campaign.id);
  const resume = useResumeReachCampaign(campaign.id);

  const canEdit = can('reach_campaigns:update');
  const busy = launch.isPending || pause.isPending || resume.isPending;

  async function run(action: () => Promise<unknown>, fallback: string) {
    setFailure(null);
    setLaunchProblems([]);
    try {
      await action();
    } catch (err) {
      const problems = launchProblemsOf(err);
      if (problems.length > 0) setLaunchProblems(problems);
      else setFailure(errorMessage(err, fallback));
    }
  }

  const basePath = `/weldreach/campaigns/${campaign.id}`;
  const tabs = [
    { id: 'sequence', label: t('reachEngage.campaign.tabs.sequence'), icon: ListOrdered },
    { id: 'prospects', label: t('reachEngage.campaign.tabs.prospects'), icon: Users },
    { id: 'mailboxes', label: t('reachEngage.campaign.tabs.mailboxes'), icon: Mail },
    { id: 'settings', label: t('reachEngage.campaign.tabs.settings'), icon: CalendarClock },
    { id: 'stats', label: t('reachEngage.campaign.tabs.stats'), icon: BarChart3 },
  ].map(({ id, ...rest }) => ({ ...rest, id, href: id === 'sequence' ? basePath : `${basePath}?tab=${id}` }));

  const pausedReasonKey = campaign.pausedReason ? PAUSED_REASON_KEYS[campaign.pausedReason] : undefined;
  const showPausedReason =
    campaign.status === 'paused' && campaign.pausedReason && campaign.pausedReason !== 'manual';

  const actions = canEdit ? (
    <>
      {campaign.status === 'draft' && (
        <Button size="sm" disabled={busy} onClick={() => setConfirmingLaunch(true)}>
          {launch.isPending ? (
            <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />
          ) : (
            <Rocket className="mr-1.5 h-4 w-4" />
          )}
          {t('reachEngage.campaign.actions.launch')}
        </Button>
      )}
      {campaign.status === 'active' && (
        <Button
          size="sm"
          variant="outline"
          disabled={busy}
          onClick={() => void run(() => pause.mutateAsync(), t('reachEngage.campaign.actions.pauseFailed'))}
        >
          {pause.isPending ? (
            <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />
          ) : (
            <Pause className="mr-1.5 h-4 w-4" />
          )}
          {t('reachEngage.campaign.actions.pause')}
        </Button>
      )}
      {campaign.status === 'paused' && (
        <Button
          size="sm"
          disabled={busy}
          onClick={() => void run(() => resume.mutateAsync(), t('reachEngage.campaign.actions.resumeFailed'))}
        >
          {resume.isPending ? (
            <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />
          ) : (
            <Play className="mr-1.5 h-4 w-4" />
          )}
          {t('reachEngage.campaign.actions.resume')}
        </Button>
      )}
    </>
  ) : undefined;

  return (
    <div className="flex h-full min-h-0 flex-col">
      <EditorWizardNav
        tabs={tabs}
        currentStep={tabs.findIndex((item) => item.id === tab) + 1}
        rightContent={
          <>
            <div ref={setActionsTarget} className="flex items-center gap-1 md:gap-2" />
            <CampaignStatusBadge status={campaign.status} />
            {actions}
          </>
        }
      />

      {(failure || launchProblems.length > 0 || showPausedReason) && (
        <div className="space-y-2 px-4 pt-3">
          <ErrorBanner error={failure} onDismiss={() => setFailure(null)} />
          {launchProblems.length > 0 && (
            <div role="alert">
              <InfoBanner variant="warning" title={t('reachEngage.campaign.launchProblems.title')}>
                <ul className="list-disc space-y-1 pl-4">
                  {launchProblems.map((problem) => (
                    <li key={problem}>
                      <Link href={LAUNCH_PROBLEM_PATHS[problem](basePath)} className="underline underline-offset-2">
                        {t(`reachEngage.campaign.launchProblems.${problem}`)}
                      </Link>
                    </li>
                  ))}
                </ul>
              </InfoBanner>
            </div>
          )}
          {showPausedReason && (
            <InfoBanner variant="warning" title={t('reachEngage.campaign.pausedTitle')}>
              {pausedReasonKey
                ? t(pausedReasonKey)
                : t('reachEngage.campaign.pausedOther', { reason: campaign.pausedReason ?? '' })}
            </InfoBanner>
          )}
        </div>
      )}

      {tab === 'sequence' ? (
        <SequenceTab campaign={campaign} canEdit={canEdit} actionsTarget={actionsTarget} />
      ) : (
        <div className="flex min-h-0 flex-1 flex-col overflow-y-auto">
          {tab === 'prospects' && <ProspectsTab campaign={campaign} canEdit={canEdit} />}
          {tab === 'mailboxes' && <MailboxesTab campaign={campaign} canEdit={canEdit} />}
          {tab === 'settings' && <SettingsTab campaign={campaign} canEdit={canEdit} />}
          {tab === 'stats' && <StatsTab campaign={campaign} />}
        </div>
      )}

      <ConfirmDialog
        open={confirmingLaunch}
        onOpenChange={setConfirmingLaunch}
        title={t('reachEngage.campaign.launchConfirm.title')}
        description={t('reachEngage.campaign.launchConfirm.description', {
          prospects: format.number(campaign.stats.prospects),
          steps: format.number(campaign.steps.length),
        })}
        confirmLabel={t('reachEngage.campaign.actions.launch')}
        cancelLabel={t('reachEngage.common.cancel')}
        onConfirm={async () => {
          await run(() => launch.mutateAsync(), t('reachEngage.campaign.actions.launchFailed'));
          setConfirmingLaunch(false);
        }}
      />
    </div>
  );
}
