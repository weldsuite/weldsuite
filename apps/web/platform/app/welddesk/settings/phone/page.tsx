/**
 * WeldDesk phone settings: what happens to calls to each number. A number's
 * route rings the agents (with a queue and a voicemail), plays a keypad menu,
 * takes a voicemail, hands the call to an AI voice agent, forwards it or hangs
 * up. Routes are edited per number in a side sheet (`phone-route-editor.tsx`).
 */

import { useMemo, useState } from 'react';
import { Loader2, Pencil } from 'lucide-react';
import { toast } from 'sonner';
import { useCan } from '@weldsuite/permissions/react';
import { Button } from '@weldsuite/ui/components/button';
import { ErrorState } from '@weldsuite/ui/components/error-banner';
import { ListTable, type ListTableAction, type ListTableColumn } from '@weldsuite/ui/components/list-table';
import { SoftBadge } from '@weldsuite/ui/components/soft-badge';
import { Link } from '@/lib/router';
import { getTranslations } from '@/lib/i18n';
import { isFeatureAvailable } from '@/lib/edition';
import { isPlaceholderNumber } from '@/lib/telephony/registration';
import {
  useDeskPhoneNumbers,
  useDeskPhoneRoutes,
  useDeskPhoneVoiceAgents,
  useSyncDeskPhoneNumbers,
  type DeskPhoneNumber,
} from '@/hooks/queries/use-desk-phone-settings-queries';
import { useDeskTeams } from '@/hooks/queries/use-desk-routing-queries';
import { useDeskSipTrunks } from '@/hooks/queries/use-desk-sip-trunk-queries';
import { PhoneRouteEditor } from './phone-route-editor';
import { SipTrunksSection } from './sip-trunks/sip-trunks-section';
import { summarizeRoute } from './phone-route-summary';
import { SettingsTabListSkeleton } from '@/app/settings/apps/skeletons';

// How calls ring, take calls, voicemail and metering are explained in the guide.
const HELP_URL = 'https://help.weldsuite.eu/welddesk/phone-channel';

export function PhoneSettingsClient() {
  const i18n = getTranslations('helpdesk');
  const tp = i18n.phoneSettingsPage;
  const t = i18n.phoneSettings;
  const trunkLabels = getTranslations('deskSipTrunks').listBadges;
  const canEdit = useCan('settings:manage');
  const numbers = useDeskPhoneNumbers();
  // A number still being ordered has no digits yet: it is routed once it has.
  const listed = useMemo(
    () => numbers.data?.filter((number) => !isPlaceholderNumber(number.phoneNumber)),
    [numbers.data],
  );
  const routes = useDeskPhoneRoutes();
  const agents = useDeskPhoneVoiceAgents();
  const teams = useDeskTeams();
  const sync = useSyncDeskPhoneNumbers();
  const trunks = useDeskSipTrunks();
  const trunkNames = useMemo(() => new Map((trunks.data ?? []).map((trunk) => [trunk.id, trunk.name])), [trunks.data]);
  const [editing, setEditing] = useState<DeskPhoneNumber | null>(null);

  const routeByNumber = useMemo(
    () => new Map((routes.data ?? []).map((route) => [route.voipPhoneNumberId, route])),
    [routes.data],
  );
  const lookups = useMemo(() => {
    const teamNames = new Map((teams.data ?? []).map((team) => [team.id, team.name]));
    const agentNames = new Map((agents.data ?? []).map((agent) => [agent.id, agent.name]));
    return { teamName: (id: string) => teamNames.get(id), agentName: (id: string) => agentNames.get(id) };
  }, [teams.data, agents.data]);

  const runSync = async () => {
    try {
      const res = await sync.mutateAsync();
      toast.success(tp.synced.replace('{count}', String(res.data?.count ?? 0)));
    } catch (err) {
      toast.error(err instanceof Error && err.message ? err.message : tp.syncFailed);
    }
  };

  const nameOf = (number: DeskPhoneNumber) => number.displayName || number.phoneNumber;

  const columns: ListTableColumn<DeskPhoneNumber>[] = [
    {
      id: 'number',
      header: t.list.columns.number,
      width: 'w-[220px]',
      cell: (number) => (
        <div className="min-w-0 space-y-0.5">
          <p className="truncate text-sm font-medium">{nameOf(number)}</p>
          {(number.displayName || number.sipTrunkId) && (
            <div className="flex flex-wrap items-center gap-1.5">
              {number.displayName && <span className="text-xs tabular-nums text-muted-foreground">{number.phoneNumber}</span>}
              {number.sipTrunkId && (
                <SoftBadge tone="neutral" data-testid="phone-number-trunk">
                  {trunkLabels.viaTrunk.replace('{name}', trunkNames.get(number.sipTrunkId) ?? trunkLabels.ownSystem)}
                </SoftBadge>
              )}
            </div>
          )}
        </div>
      ),
    },
    {
      id: 'route',
      header: t.list.columns.route,
      width: 'min-w-[200px] flex-1',
      cell: (number) => (
        <p className="text-sm text-muted-foreground" data-testid="phone-route-summary">
          {summarizeRoute(routeByNumber.get(number.id), lookups, t.summary)}
        </p>
      ),
    },
  ];

  const actions: ListTableAction<DeskPhoneNumber>[] = [
    { id: 'edit', label: t.list.edit, icon: Pencil, onClick: (number) => setEditing(number) },
  ];

  // An empty list stays a quiet table: one muted line, with where numbers come from.
  const emptyMessage = (
    <span className="text-sm">
      {tp.emptyTitle}.{' '}
      {
        // Where numbers can't be bought or ported, don't send people to buy one.
        isFeatureAvailable('phone-number-purchase') ? (
          <>
            {tp.provisionPrefix}{' '}
            <Link href="/settings/apps/phone-numbers" className="underline underline-offset-2">
              {tp.phoneNumbersLink}
            </Link>
            {tp.provisionSuffix}
          </>
        ) : (
          tp.provisionUnavailable
        )
      }
    </span>
  );

  let body: React.ReactNode;
  if (numbers.isLoading || routes.isLoading) {
    body = <SettingsTabListSkeleton header={false} />;
  } else if (numbers.isError || routes.isError) {
    body = (
      <ErrorState
        message={t.list.loadError}
        onRetry={() => {
          void numbers.refetch();
          void routes.refetch();
        }}
      />
    );
  } else {
    body = (
      <div data-testid="phone-number-list">
        <ListTable
          columns={columns}
          data={listed ?? []}
          // Framed like the other settings lists, and kept as a table (frame and
          // column headers) with one line inside when there is nothing to list.
          className="overflow-clip rounded-lg border [&>*:last-child]:border-b-0"
          rowKey={(number) => number.id}
          onRowClick={(number) => setEditing(number)}
          rowLabel={(number) => t.list.editFor.replace('{name}', nameOf(number))}
          actions={actions}
          emptyMessage={emptyMessage}
          headerWhenEmpty
        />
      </div>
    );
  }

  return (
    <div className="flex-1 overflow-y-auto">
      <div className="space-y-6" data-testid="phone-settings">
        {/* The buttons share the title's row, so the description has the full
            width and stays on one line. */}
        <div>
          <div className="flex flex-wrap items-start justify-between gap-3">
            <h1 className="text-2xl font-semibold tracking-tight">{tp.title}</h1>
            <div className="flex gap-2">
              <Button variant="outline" size="sm" asChild>
                <Link href="/settings/apps/welddesk/voice-agents">{tp.voiceAgents}</Link>
              </Button>
              <Button variant="outline" size="sm" onClick={() => void runSync()} disabled={sync.isPending}>
                {sync.isPending && <Loader2 className="animate-spin" />}
                {tp.syncNumbers}
              </Button>
            </div>
          </div>
          <p className="mt-1 text-sm text-muted-foreground">
            {tp.description}{' '}
            <a
              href={HELP_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="font-medium text-foreground underline underline-offset-2 hover:no-underline"
            >
              {tp.helpLink}
            </a>
          </p>
        </div>

        {body}

        <SipTrunksSection />
      </div>

      <PhoneRouteEditor
        open={editing !== null}
        onOpenChange={(open) => !open && setEditing(null)}
        number={editing}
        route={editing ? routeByNumber.get(editing.id) : undefined}
        teams={teams.data ?? []}
        agents={agents.data ?? []}
        canEdit={canEdit}
      />
    </div>
  );
}

export default function PhoneSettingsPage() {
  return <PhoneSettingsClient />;
}
