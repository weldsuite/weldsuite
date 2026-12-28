
import * as React from 'react';
import { useState, useEffect } from 'react';
import { Loader2, Trash2, Plus, AlertTriangle, Users } from 'lucide-react';
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@weldsuite/ui/components/dialog';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@weldsuite/ui/components/select';
import { Alert, AlertDescription, AlertTitle } from '@weldsuite/ui/components/alert';
import { Button } from '@weldsuite/ui/components/button';
import { Input } from '@weldsuite/ui/components/input';
import { toast } from 'sonner';
import { useTranslations } from '@weldsuite/i18n/client';
import { useI18n } from '@/lib/i18n/provider';
import { useAppApiClient, useAppApi } from '@/lib/api/use-app-api';
import type { Role } from '@/lib/api/types/rbac.types';
import { useRouter } from '@/lib/router';
import { InviteeAge, NO_AGE_ANSWER, ageFields, missingAgeAnswer, type InviteeAgeAnswer } from '@/components/invitee-age';
import { isFeatureAvailable } from '@/lib/edition';
import { cn } from '@/lib/utils';
import { useInstalledApps } from '@/hooks/use-installed-apps';
import { usePlanLimits } from '@/hooks/queries/use-billing-queries';

interface PrepaidSeatsInfo {
  prepaidSeats: number;
  usedSeats: number;
  availableSeats: number;
  canAddMore: boolean;
}

interface InviteMemberDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

interface InviteEntry {
  id: string;
  email: string;
  name: string;
  roleId: string;
  /** Asked in a private workspace only. */
  age: InviteeAgeAnswer;
}

interface MemberLimitsInfo {
  limit: number | null;
  current: number;
  atLimit: boolean;
  planName: string;
  /** A private workspace: say of everyone whether they are younger than 16. */
  asksAge?: boolean;
}

/**
 * Pseudo role value for an EMPLOYEE member (WeldHR): no role, a fixed My HR +
 * WeldChat permission set, and still a paid seat. Sent as memberType, never
 * as a roleId.
 */
const EMPLOYEE_ROLE_VALUE = '__employee';

const newBlankInvite = (roleId = ''): InviteEntry => ({
  id: crypto.randomUUID(),
  email: '',
  name: '',
  roleId,
  age: NO_AGE_ANSWER,
});

const findRoleByName = (roles: Role[], target: string) =>
  roles.find((r) => r.name.toUpperCase() === target);

/** Prefer Member, then Viewer, otherwise the first available role. */
const pickDefaultRole = (roles: Role[]): Role | undefined =>
  findRoleByName(roles, 'MEMBER') ?? findRoleByName(roles, 'VIEWER') ?? roles[0];

/** Give every invite whose role is no longer available the default role. */
function applyDefaultRole(invites: InviteEntry[], availableRoles: Role[], defaultRole: Role): InviteEntry[] {
  const roleIsAvailable = (roleId: string) => availableRoles.some((r) => r.id === roleId);
  return invites.map((inv) => (roleIsAvailable(inv.roleId) ? inv : { ...inv, roleId: defaultRole.id }));
}

const getRoleLabel = (roleName: string, labels: { owner: string; admin: string; member: string; viewer: string }) => {
  const upper = roleName.toUpperCase();
  switch (upper) {
    case 'OWNER': return labels.owner;
    case 'ADMIN': return labels.admin;
    case 'MEMBER': return labels.member;
    case 'VIEWER': return labels.viewer;
    default:
      return roleName
        .split(/[\s_-]+/)
        .map((p) => p.charAt(0).toUpperCase() + p.slice(1).toLowerCase())
        .join(' ');
  }
};

/**
 * Whether a full workspace is full because of the seats it bought, not
 * because of the plan's own user cap. `/member-limits` reports the bought
 * seats as the limit on a billed plan, so it is the plan's `maxMembers`
 * (`/billing/limits`) that tells the two apart. Unknown (not loaded, or the
 * caller may not read billing) counts as the plan's cap, the old wording.
 */
export function isSeatBound(
  memberLimits: MemberLimitsInfo | null,
  plan: { loaded: boolean; maxMembers: number | null | undefined },
): boolean {
  if (!memberLimits?.atLimit || memberLimits.limit === null || !plan.loaded) return false;
  return plan.maxMembers == null || plan.maxMembers > memberLimits.limit;
}

interface MemberLimitNoticesProps {
  memberLimits: MemberLimitsInfo | null;
  prepaidSeats: PrepaidSeatsInfo | null;
  isPaidPlan: boolean;
  /** The workspace is full because every bought seat is in use, while its plan allows more users. */
  seatBound: boolean;
  /** The plan's own user cap, when it has one. */
  planMaxMembers: number | null;
  /** The plan is full, but sells extra places by the month. */
  canAddExtra: boolean;
}

function MemberLimitNotices({ memberLimits, prepaidSeats, isPaidPlan, seatBound, planMaxMembers, canAddExtra }: Readonly<MemberLimitNoticesProps>) {
  const { t, plural, format } = useI18n();
  const ti = t.common.inviteMember;
  const memberCount = (n: number) => plural(n, ti.memberCount);
  const seatCount = (n: number) => plural(n, ti.seatCount);
  // Edition flags (4.F3): without billing there is no plan to upgrade to and no seat to buy.
  const billingAvailable = isFeatureAvailable('billing');
  return (
    <>
      {/* Show member limit warning when at limit */}
      {memberLimits?.atLimit && seatBound && (
        <Alert variant="destructive" className="mb-4">
          <AlertTriangle className="h-4 w-4" />
          <AlertTitle>{ti.seatsInUseTitle}</AlertTitle>
          <AlertDescription>
            {planMaxMembers !== null && (
              <>{format(ti.planAllowsUpTo, { plan: memberLimits.planName, limit: memberCount(planMaxMembers) })}{' '}</>
            )}
            {format(ti.seatsInUseDescription, { seats: seatCount(memberLimits.limit ?? 0) })}
          </AlertDescription>
        </Alert>
      )}

      {memberLimits?.atLimit && !seatBound && (
        <Alert variant="destructive" className="mb-4">
          <AlertTriangle className="h-4 w-4" />
          <AlertTitle>{ti.memberLimitReached}</AlertTitle>
          <AlertDescription>
            {format(ti.planAllowsUpTo, { plan: memberLimits.planName, limit: memberCount(memberLimits.limit ?? 0) })}{' '}
            {format(ti.currentlyHave, { current: memberCount(memberLimits.current) })}
            {billingAvailable && <> {canAddExtra ? ti.addExtraMember : ti.upgradeToAddMore}</>}
          </AlertDescription>
        </Alert>
      )}

      {/* Show current member count info when not at limit but has a limit (free plan) */}
      {memberLimits && !memberLimits.atLimit && memberLimits.limit !== null && (
        <p className="text-sm text-muted-foreground mb-4">
          {format(ti.membersUsed, { current: memberLimits.current, limit: memberLimits.limit, plan: memberLimits.planName })}
        </p>
      )}

      {/* Show prepaid seats info for paid plans; an unlimited workspace (nothing left to count, room for more) shows none */}
      {isPaidPlan && prepaidSeats && (prepaidSeats.availableSeats > 0 ? billingAvailable : !prepaidSeats.canAddMore) && (
        <div className="mb-4">
          {prepaidSeats.availableSeats > 0 ? (
            <div className="flex items-center gap-2 text-sm text-muted-foreground">
              <Users className="h-4 w-4" />
              <span>
                {format(ti.seatsAvailable, { seats: seatCount(prepaidSeats.availableSeats) })}
                <span className="text-muted-foreground/70"> {format(ti.seatsUsed, { used: prepaidSeats.usedSeats, total: prepaidSeats.prepaidSeats })}</span>
              </span>
            </div>
          ) : (
            <Alert variant="destructive">
              <AlertTriangle className="h-4 w-4" />
              <AlertTitle>{ti.noSeatsAvailable}</AlertTitle>
              <AlertDescription>
                {format(ti.allSeatsInUse, { seats: seatCount(prepaidSeats.prepaidSeats) })}
                {billingAvailable && <> {ti.purchaseMoreSeats}</>}
              </AlertDescription>
            </Alert>
          )}
        </div>
      )}
    </>
  );
}

interface InviteRowProps {
  invite: InviteEntry;
  roles: Role[];
  /** Label for the Employee option; omitted when WeldHR is not installed. */
  employeeLabel?: string;
  isLoading: boolean;
  canRemove: boolean;
  asksAge: boolean;
  /** The fields to mark as still missing. */
  missing: InviteField[];
  onUpdate: (id: string, field: InviteField, value: string) => void;
  onAgeChange: (id: string, age: InviteeAgeAnswer) => void;
  onRemove: (id: string) => void;
}

function InviteRow({ invite, roles, employeeLabel, isLoading, canRemove, asksAge, missing, onUpdate, onAgeChange, onRemove }: Readonly<InviteRowProps>) {
  const { t } = useI18n();
  const ti = t.common.inviteMember;
  const missingId = `invite-missing-${invite.id}`;
  const missingProps = (field: InviteField) =>
    missing.includes(field) ? { 'aria-invalid': true, 'aria-describedby': missingId } : {};
  return (
    <div className="space-y-2">
      <div className="flex gap-2 items-start">
        <div className={cn('flex-1 grid gap-2', asksAge ? 'grid-cols-2' : 'grid-cols-[1fr_1fr_120px]')}>
          <Input
            type="email"
            placeholder={t.common.labels.email}
            value={invite.email}
            onChange={(e) => onUpdate(invite.id, 'email', e.target.value)}
            disabled={isLoading}
            className="focus-visible:ring-0 focus-visible:ring-offset-0"
            {...missingProps('email')}
          />
          <Input
            type="text"
            placeholder={t.common.labels.name}
            value={invite.name}
            onChange={(e) => onUpdate(invite.id, 'name', e.target.value)}
            disabled={isLoading}
            className="focus-visible:ring-0 focus-visible:ring-offset-0"
            {...missingProps('name')}
          />
          {/* A private workspace: everyone joins as a member; the member list changes that. */}
          {!asksAge && (
            <Select
              value={invite.roleId}
              // Radix reports '' when the value arrives together with its options: not a choice.
              onValueChange={(value) => {
                if (value) onUpdate(invite.id, 'roleId', value);
              }}
              disabled={isLoading || roles.length === 0}
            >
              <SelectTrigger className="w-full" {...missingProps('roleId')}>
                <SelectValue placeholder={ti.rolePlaceholder} />
              </SelectTrigger>
              <SelectContent>
                {roles.map((role) => (
                  <SelectItem key={role.id} value={role.id}>
                    {getRoleLabel(role.name, ti.roles)}
                    {!role.isSystemRole && (
                      <span className="ml-1 text-xs text-muted-foreground">
                        {ti.customRole}
                      </span>
                    )}
                  </SelectItem>
                ))}
                {employeeLabel && (
                  <SelectItem value={EMPLOYEE_ROLE_VALUE}>{employeeLabel}</SelectItem>
                )}
              </SelectContent>
            </Select>
          )}
        </div>
        {canRemove && (
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="h-9 w-9 shrink-0"
            onClick={() => onRemove(invite.id)}
            disabled={isLoading}
          >
            <Trash2 className="h-4 w-4" />
          </Button>
        )}
      </div>
      {missing.length > 0 && (
        <p id={missingId} className="text-xs text-destructive">
          {missing.map((field) => ti.missing[field]).join(' ')}
        </p>
      )}
      {asksAge && (
        <InviteeAge
          name={invite.name}
          value={invite.age}
          onChange={(age) => onAgeChange(invite.id, age)}
          disabled={isLoading}
        />
      )}
    </div>
  );
}

type InviteField = 'email' | 'name' | 'roleId';

/** Nothing typed in it: such a row is left out of the send. */
const isBlankInvite = (invite: InviteEntry) => !invite.email.trim() && !invite.name.trim();

/** What a row still needs before it can be sent. Without a role the server makes them a member (`asksAge`). */
function missingInviteFields(invite: InviteEntry, asksAge: boolean): InviteField[] {
  const missing: InviteField[] = [];
  if (!invite.email.trim()) missing.push('email');
  if (!invite.name.trim()) missing.push('name');
  if (!invite.roleId && !asksAge) missing.push('roleId');
  return missing;
}

function sendInvitesLabel(
  invites: InviteEntry[],
  ti: { sendInvitesNone: string; sendInvites: { one: string; other: string } },
  pluralize: (count: number, forms: { one: string; other: string }) => string,
): string {
  const filled = invites.filter((i) => !isBlankInvite(i)).length;
  return filled === 0 ? ti.sendInvitesNone : pluralize(filled, ti.sendInvites);
}

export function InviteMemberDialog({ open, onOpenChange }: Readonly<InviteMemberDialogProps>) {
  const [invites, setInvites] = useState<InviteEntry[]>([newBlankInvite()]);
  const [isLoading, setIsLoading] = useState(false);
  /** Send was pressed with a half-filled row: those rows say what they miss. */
  const [showMissing, setShowMissing] = useState(false);
  const [roles, setRoles] = useState<Role[]>([]);
  const [memberLimits, setMemberLimits] = useState<MemberLimitsInfo | null>(null);
  const [prepaidSeats, setPrepaidSeats] = useState<PrepaidSeatsInfo | null>(null);
  const router = useRouter();
  const t = useTranslations();
  const { t: tr, plural, format } = useI18n();
  const ti = tr.common.inviteMember;
  const tCancel = tr.common.actions.cancel;
  const { getClient } = useAppApiClient();
  const { teamMembers } = useAppApi();
  const { data: installedApps } = useInstalledApps();
  // The plan's own user cap, to tell a full plan from a workspace that only ran out of bought seats.
  const { data: planLimitsData, isSuccess: planLimitsLoaded } = usePlanLimits(open && isFeatureAvailable('billing'));
  const planMaxMembers = planLimitsData?.data?.maxMembers ?? null;
  const hrInstalled = (installedApps ?? []).some((app) => app.appCode === 'weldhr');
  const employeeLabel = hrInstalled ? t('sweep.settings.team.inviteAsEmployee') : undefined;

  // Check if this is a paid plan (no hard limit)
  const isPaidPlan = memberLimits !== null && memberLimits.limit === null;

  useEffect(() => {
    if (open) {
      // Load available roles when dialog opens — system + custom, minus OWNER.
      // app-api GET /api/roles (was api-worker GET /settings/roles).
      getClient().then(async (client) => {
        try {
          const result = await client.get<{ data?: Role[] }>('/roles');
          if (result.data) {
            const availableRoles = result.data.filter(
              (r) => r.name.toUpperCase() !== 'OWNER',
            );
            setRoles(availableRoles);

            // Pick a sensible default: prefer Member, then Viewer, otherwise first available
            const defaultRole = pickDefaultRole(availableRoles);
            if (defaultRole) {
              setInvites((prev) => applyDefaultRole(prev, availableRoles, defaultRole));
            }
          }
        } catch {
          // Role list stays empty — the role select is disabled below when empty.
        }
      });

      // Load member limits and prepaid seats info — app-api /api/member-limits
      // and /api/prepaid-seats (were /settings/member-limits and
      // /settings/prepaid-seats).
      getClient().then(async (client) => {
        try {
          const [limitsResult, seatsResult] = await Promise.all([
            client.get<{ data?: MemberLimitsInfo }>('/member-limits'),
            client.get<{ data?: PrepaidSeatsInfo }>('/prepaid-seats'),
          ]);
          if (limitsResult.data) {
            setMemberLimits(limitsResult.data);
          }
          if (seatsResult.data) {
            setPrepaidSeats(seatsResult.data);
          }
        } catch {
          // Member limits / prepaid seats stay null — UI treats null as "no limit info".
        } finally {
        }
      });
    }
  }, [open, getClient]);

  const defaultRoleId = pickDefaultRole(roles)?.id ?? '';

  const addInvite = () => {
    setInvites([...invites, newBlankInvite(defaultRoleId)]);
  };

  const removeInvite = (id: string) => {
    if (invites.length > 1) {
      setInvites(invites.filter(invite => invite.id !== id));
    }
  };

  const updateInvite = (id: string, field: InviteField, value: string) => {
    setInvites(invites.map(invite =>
      invite.id === id ? { ...invite, [field]: value } : invite
    ));
  };

  const updateAge = (id: string, age: InviteeAgeAnswer) => {
    setInvites(invites.map((invite) => (invite.id === id ? { ...invite, age } : invite)));
  };

  const asksAge = memberLimits?.asksAge === true;

  // Toast one result per invite: a summary for the successes, one error per failure.
  const reportInviteResults = (results: PromiseSettledResult<unknown>[], validInvites: InviteEntry[]) => {
    const succeeded = results.filter((r) => r.status === 'fulfilled').length;
    const failures = results
      .map((result, i) => ({ result, invite: validInvites[i] }))
      .filter(({ result }) => result.status === 'rejected');

    if (succeeded > 0) {
      toast.success(plural(succeeded, ti.invitationsSent), {
        description: failures.length > 0 ? format(ti.couldNotBeSent, { count: failures.length }) : undefined,
      });
      // The ones that failed stay in the window, to correct and send again.
      if (failures.length === 0) resetAndClose();
      else setInvites(failures.map(({ invite }) => invite));
    }

    // Show a specific toast for each failed invite
    for (const { result, invite } of failures) {
      const message = (result as PromiseRejectedResult).reason?.message;
      toast.error(format(ti.couldNotInvite, { email: invite.email }), {
        description: message || ti.tryAgainLater,
      });
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();

    const validInvites = invites.filter((invite) => !isBlankInvite(invite));

    if (validInvites.length === 0) {
      toast.error(ti.fillAtLeastOne);
      return;
    }

    // A half-filled row is a person they meant to invite: say what is missing, send nothing yet.
    if (validInvites.some((invite) => missingInviteFields(invite, asksAge).length > 0)) {
      setShowMissing(true);
      toast.error(ti.incompleteInvites);
      return;
    }

    // A private workspace: everyone's age, and a parent's or guardian's permission for a child.
    const unanswered = asksAge ? validInvites.map((invite) => missingAgeAnswer(invite.age)).find(Boolean) : null;
    if (unanswered) {
      toast.error(unanswered === 'age' ? ti.guardian.ageMissing : ti.guardian.consentMissing);
      return;
    }

    // Check if we have enough prepaid seats for paid plans
    if (isPaidPlan && prepaidSeats && validInvites.length > prepaidSeats.availableSeats) {
      toast.error(ti.notEnoughSeats, {
        description: format(ti.notEnoughSeatsDescription, {
          available: plural(prepaidSeats.availableSeats, ti.seatCount),
          requested: plural(validInvites.length, ti.memberCount),
        }),
      });
      return;
    }

    setIsLoading(true);

    try {
      const results = await Promise.allSettled(
        validInvites.map(invite =>
          teamMembers.inviteMember({
            email: invite.email.trim(),
            name: invite.name.trim(),
            ...(invite.roleId === EMPLOYEE_ROLE_VALUE
              ? { memberType: 'EMPLOYEE' as const }
              : { roleId: invite.roleId || undefined }),
            ...(asksAge ? ageFields(invite.age) : {}),
          })
        )
      );
      reportInviteResults(results, validInvites);
    } catch (error) {
      console.error('Error inviting users:', error);
      toast.error(ti.sendFailed, {
        description: error instanceof Error ? error.message : ti.unexpectedError,
      });
    } finally {
      setIsLoading(false);
    }
  };

  const handleBuyMoreSeats = () => {
    onOpenChange(false);
    router.push('/settings/billing?action=buy-seats');
  };

  const resetAndClose = () => {
    setInvites([newBlankInvite()]);
    setShowMissing(false);
    setMemberLimits(null);
    setPrepaidSeats(null);
    onOpenChange(false);
  };

  const handleOpenChange = (newOpen: boolean) => {
    if (!newOpen) {
      // Reset form and limits when closing
      setInvites([newBlankInvite()]);
      setShowMissing(false);
      setMemberLimits(null);
      setPrepaidSeats(null);
    }
    onOpenChange(newOpen);
  };

  const handleAddExtra = () => {
    onOpenChange(false);
    router.push('/settings/billing?action=extra-member');
  };

  const handleUpgrade = () => {
    onOpenChange(false);
    router.push('/settings/plans');
  };

  const seatBound = isSeatBound(memberLimits, { loaded: planLimitsLoaded, maxMembers: planMaxMembers });
  const canAddExtra = (planLimitsData?.data?.extraMembersLeft ?? 0) > 0;

  // Check if user can invite (has available seats for paid plan)
  const noSeatsAvailable = isPaidPlan && prepaidSeats && !prepaidSeats.canAddMore;
  // Edition flags (4.F3): plans and seats are bought through billing.
  const billingAvailable = isFeatureAvailable('billing');

  // What makes room in a full workspace.
  let fullAction = { label: ti.upgradePlan, onClick: handleUpgrade };
  if (seatBound) fullAction = { label: ti.addSeats, onClick: handleBuyMoreSeats };
  else if (canAddExtra) fullAction = { label: ti.addExtraMemberButton, onClick: handleAddExtra };

  // Render the invite form body: upgrade / buy-seats prompt or the form itself
  const renderInviteBody = () => {
    if (memberLimits?.atLimit) {
      return (
        <DialogFooter>
          <Button
            type="button"
            variant="outline"
            onClick={() => handleOpenChange(false)}
          >
            {tCancel}
          </Button>
          {billingAvailable && (
            <Button onClick={fullAction.onClick}>{fullAction.label}</Button>
          )}
        </DialogFooter>
      );
    }
    if (noSeatsAvailable) {
      return (
        <DialogFooter>
          <Button
            type="button"
            variant="outline"
            onClick={() => handleOpenChange(false)}
          >
            {tCancel}
          </Button>
          {billingAvailable && (
            <Button onClick={handleBuyMoreSeats}>
              {ti.buyMoreSeats}
            </Button>
          )}
        </DialogFooter>
      );
    }
    return (
      <form onSubmit={handleSubmit}>
        <div className="grid gap-4 py-4">
          <div className="space-y-3 max-h-[300px] overflow-y-auto">
            {invites.map((invite) => (
              <InviteRow
                key={invite.id}
                invite={invite}
                roles={roles}
                employeeLabel={employeeLabel}
                isLoading={isLoading}
                canRemove={invites.length > 1}
                asksAge={asksAge}
                missing={showMissing && !isBlankInvite(invite) ? missingInviteFields(invite, asksAge) : []}
                onAgeChange={updateAge}
                onUpdate={updateInvite}
                onRemove={removeInvite}
              />
            ))}
          </div>

          <Button
            type="button"
            variant="outline"
            size="sm"
            className="w-fit text-gray-600"
            onClick={addInvite}
            disabled={isLoading}
          >
            <Plus className="h-4 w-4 mr-1" />
            {ti.addAnother}
          </Button>

        </div>

        <DialogFooter>
          <Button
            type="button"
            variant="outline"
            onClick={() => handleOpenChange(false)}
            disabled={isLoading}
          >
            {tCancel}
          </Button>
          <Button type="submit" disabled={isLoading}>
            {isLoading ? (
              <>
                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                {ti.sending}
              </>
            ) : (
              sendInvitesLabel(invites, ti, plural)
            )}
          </Button>
        </DialogFooter>
      </form>
    );
  };

  // Render invite form step
  const renderInviteForm = () => (
    <>
      <DialogHeader>
        <DialogTitle>
          {asksAge ? t('sweep.settings.team.inviteMember') : ti.title}
        </DialogTitle>
      </DialogHeader>

      <MemberLimitNotices
        memberLimits={memberLimits}
        prepaidSeats={prepaidSeats}
        isPaidPlan={isPaidPlan}
        seatBound={seatBound}
        planMaxMembers={planMaxMembers}
        canAddExtra={canAddExtra}
      />

      {renderInviteBody()}
    </>
  );

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent className="sm:max-w-[600px]">
        {renderInviteForm()}
      </DialogContent>
    </Dialog>
  );
}
