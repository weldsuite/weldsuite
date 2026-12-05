/**
 * `/invite?invitation_id=…&org_id=…&email=…&org_name=…`: the invitation link
 * where WeldSuite keeps the invitation (membership mode, WeldID; ADR SEC-019).
 *
 * The page shows the invitation before anything happens: which workspace,
 * who invited, the role and the address it was sent to
 * (`/public/invitations/:token`, no session needed). Then:
 *
 * - **Signed out**: sign in, or create an account, with that address filled
 *   in. The provider comes back here with `accept=1`, and the invitation is
 *   accepted at once: the person already chose to.
 * - **Signed in as the invited address**: one button joins.
 * - **Signed in as someone else**: say so, and offer to sign out (accepting
 *   would be refused: it takes the invited, verified address).
 * - Expired, withdrawn or already used: say which, and what to do next.
 *
 * Once joined, the workspace opens by its slug, activated by the id the auth
 * provider lists it under (`workspaceRefOf`: `workspaces.id` on WeldID). The
 * organization id the backend also answers matches no workspace there, which
 * was the "Workspace not found" screen after accepting.
 */

import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { CheckCircle2, Clock, Loader2, MailWarning, Undo2, UserCheck, UserX } from 'lucide-react';
import { Avatar, AvatarFallback, AvatarImage } from '@weldsuite/ui/components/avatar';
import { Button } from '@weldsuite/ui/components/button';
import { InfoBanner } from '@weldsuite/ui/components/info-banner';
import { PageLoader } from '@weldsuite/ui/components/page-loader';
import type { AcceptedInvitation } from '@weldsuite/app-api-client/schemas/invitations';
import {
  getAccountUrl,
  isWeldIdProvider,
  redirectToSignIn,
  useAuth,
  useOrganizationList,
  useUser,
  workspaceRefOf,
  type AuthMembership,
  type SetActive,
} from '@/lib/auth';
import { useAcceptInvitation, useInvitationPreview } from '@/hooks/queries/use-settings-queries';
import type { InvitationPreview } from '@/lib/api/invitation-preview';
import { getTranslations } from '@/lib/i18n';
import { formatMediumDateNow } from '@/lib/i18n/date-locale';
import { Trans } from '@/lib/i18n/trans';
import { setPendingOrganization } from '@/lib/pending-organization';
import { findWorkspace, workspacePath } from '@/lib/workspace-url';
import { keptRefusal, type KeptRefusal } from './kept-refusal';

/** On the way back from a sign-in this page started: accept straight away. */
export const ACCEPT_PARAM = 'accept';

/** How long "You're in!" shows before the workspace opens. */
const WELCOME_MS = 900;

export interface InvitationLandingProps {
  invitationId: string;
  /** From the link: the organization id of the workspace. */
  orgId?: string;
  /** From the link: shown when the preview can't be read. */
  orgName?: string;
  email?: string;
}

/** Where the acceptance stands on this page. */
export type JoinOutcome = 'idle' | 'joining' | 'joined' | KeptRefusal;

export type LandingStep =
  | 'loading'
  | 'signed-out'
  | 'join'
  | 'wrong-account'
  | 'joined'
  | 'expired'
  | 'revoked'
  | 'used'
  | 'unverified'
  | 'failed';

export interface LandingInput {
  authLoaded: boolean;
  signedIn: boolean;
  /** The signed-in account's address. */
  userEmail: string | null;
  /** The invitation; null when there is none, undefined while it is read or when it can't be. */
  preview: InvitationPreview | null | undefined;
  previewLoading: boolean;
  /** The address the invitation was sent to (the preview's, else the link's). */
  inviteeEmail: string | null;
  outcome: JoinOutcome;
}

const sameAddress = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/** Which screen the page shows. Pure, so every case is a test row. */
export function landingStep(input: LandingInput): LandingStep {
  const { outcome } = input;
  if (outcome === 'joined') return 'joined';
  if (outcome === 'joining') return 'join';
  if (outcome === 'expired') return 'expired';
  if (outcome === 'used') return 'used';
  if (outcome === 'wrong_account') return 'wrong-account';
  if (outcome === 'unverified') return 'unverified';
  // A failed acceptance stays on the join screen, with the error on it.
  if (outcome === 'failed') return 'failed';

  if (!input.authLoaded || input.previewLoading) return 'loading';
  const status = input.preview?.status;
  if (status === 'expired') return 'expired';
  if (status === 'revoked') return 'revoked';
  // Accepted, or no such invitation (used and gone, or never there).
  if (status === 'accepted' || input.preview === null) return 'used';
  if (!input.signedIn) return 'signed-out';
  if (input.inviteeEmail && input.userEmail && !sameAddress(input.inviteeEmail, input.userEmail)) {
    return 'wrong-account';
  }
  return 'join';
}

/** This page's URL with `accept=1`: where a sign-in started here comes back to. */
function returnToAccept(): string {
  const url = new URL(window.location.href);
  url.searchParams.set(ACCEPT_PARAM, '1');
  return `${url.pathname}${url.search}`;
}

/** Whether this page was opened with `accept=1`. */
function hasAcceptParam(): boolean {
  if (typeof window === 'undefined') return false;
  return new URL(window.location.href).searchParams.get(ACCEPT_PARAM) === '1';
}

/** Take `accept=1` out of the address bar, so a reload doesn't accept again. */
function dropAcceptParam(): void {
  const url = new URL(window.location.href);
  url.searchParams.delete(ACCEPT_PARAM);
  window.history.replaceState(window.history.state, '', `${url.pathname}${url.search}${url.hash}`);
}

const delay = (ms: number) => new Promise<void>((resolve) => window.setTimeout(resolve, ms));

/**
 * Open the workspace just joined: by the id the auth provider lists it under,
 * at its slug. The membership list is read again first, so the new workspace
 * (and its slug) is in it when the page loads.
 */
export async function openJoinedWorkspace(
  joined: AcceptedInvitation,
  deps: { fallbackOrgId?: string; revalidate?: () => Promise<unknown>; setActive?: SetActive },
): Promise<void> {
  const ref =
    workspaceRefOf({ organizationId: joined.organizationId ?? joined.workspaceId, workspaceId: joined.workspaceId }) ??
    deps.fallbackOrgId ??
    null;
  if (!ref) {
    window.location.replace('/');
    return;
  }
  const target = workspacePath(joined.workspaceSlug || ref, '/');
  // Survives the provider coming back with the previous workspace.
  setPendingOrganization(ref);
  await Promise.all([deps.revalidate?.().catch(() => undefined), delay(WELCOME_MS)]);
  // Where switching is a local choice (WeldID) the page then opens on
  // the workspace at once; a provider round trip comes back to `target`.
  await deps.setActive?.({ organization: ref, returnTo: target }).catch(() => undefined);
  window.location.replace(target);
}

// ── Layout ────────────────────────────────────────────────────────────────

function InviteShell({ children }: Readonly<{ children: ReactNode }>) {
  const t = getTranslations('common');
  return (
    <main className="min-h-dvh bg-gray-50 flex flex-col items-center justify-center px-4 py-10">
      <img src="/weldsuite-logo.svg" alt={t.auth.logoAlt} className="h-7 mb-8" />
      <div className="w-full max-w-[440px] rounded-2xl border border-gray-200 bg-white p-6 sm:p-8 shadow-sm">
        {children}
      </div>
    </main>
  );
}

function WorkspaceMark({ name, imageUrl }: Readonly<{ name: string; imageUrl?: string | null }>) {
  const initial = name.trim().charAt(0).toUpperCase() || '?';
  return (
    <Avatar className="size-14 mx-auto mb-4">
      {imageUrl ? <AvatarImage src={imageUrl} /> : null}
      <AvatarFallback className="bg-gray-900 text-white text-xl font-semibold">{initial}</AvatarFallback>
    </Avatar>
  );
}

function StatusIcon({ icon, tone }: Readonly<{ icon: ReactNode; tone: 'neutral' | 'warning' | 'success' }>) {
  const tones = {
    neutral: 'bg-gray-100 text-gray-700',
    warning: 'bg-amber-50 text-amber-600',
    success: 'bg-green-50 text-green-600',
  } as const;
  return (
    <div className={`mx-auto mb-4 flex size-14 items-center justify-center rounded-full ${tones[tone]}`} aria-hidden="true">
      {icon}
    </div>
  );
}

const strong = (text: string) => <span className="font-medium text-gray-900">{text}</span>;

function InvitationHeader({
  workspaceName,
  imageUrl,
  inviterName,
}: Readonly<{ workspaceName: string; imageUrl?: string | null; inviterName?: string | null }>) {
  const t = getTranslations('common').invite.landing;
  return (
    <div className="text-center mb-6">
      <WorkspaceMark name={workspaceName} imageUrl={imageUrl} />
      <p className="text-sm text-gray-600">
        {inviterName ? <Trans template={t.invitedYouToJoin} values={{ inviter: strong(inviterName) }} /> : t.youreInvitedToJoin}
      </p>
      <h1 className="mt-1 text-[24px] font-semibold text-gray-900 break-words">{workspaceName}</h1>
    </div>
  );
}

function InvitationDetails({ preview, inviteeEmail }: Readonly<{ preview?: InvitationPreview | null; inviteeEmail: string | null }>) {
  const t = getTranslations('common').invite.landing;
  const rows: Array<[string, string]> = [];
  if (preview) rows.push([t.roleLabel, t.roles[preview.role]]);
  if (inviteeEmail) rows.push([t.invitationForLabel, inviteeEmail]);
  if (preview?.expiresAt) rows.push([t.expiresLabel, formatMediumDateNow(preview.expiresAt)]);
  if (rows.length === 0) return null;
  return (
    <dl className="mb-6 divide-y divide-gray-100 rounded-xl border border-gray-200 bg-gray-50 text-sm">
      {rows.map(([label, value]) => (
        <div key={label} className="flex items-center justify-between gap-4 px-4 py-3">
          <dt className="text-gray-500">{label}</dt>
          <dd className="min-w-0 truncate font-medium text-gray-900" title={value}>
            {value}
          </dd>
        </div>
      ))}
    </dl>
  );
}

// On the `default` button variant: the page is always light, like the
// sign-in screens, and that variant has no `dark:` styles to undo.
const PRIMARY = 'w-full h-[42px] rounded-lg bg-gray-900 hover:bg-gray-800 text-white text-[14px] font-medium';
const SECONDARY =
  'w-full h-[42px] rounded-lg border border-gray-300 bg-white text-gray-800 hover:bg-gray-50 text-[14px] font-medium';
const QUIET =
  'w-full h-[40px] rounded-lg bg-transparent text-gray-600 hover:text-gray-900 hover:bg-gray-100 text-[14px] font-normal';

function Busy({ label }: Readonly<{ label: string }>) {
  return (
    <>
      <Loader2 className="size-4 motion-safe:animate-spin" aria-hidden="true" />
      {label}
    </>
  );
}

/** A screen with an icon, a title, a sentence and actions: the invitation's end states. */
function OutcomeScreen({
  icon,
  title,
  children,
  actions,
}: Readonly<{ icon: ReactNode; title: string; children: ReactNode; actions: ReactNode }>) {
  return (
    <InviteShell>
      <div className="text-center">
        {icon}
        <h1 className="text-[22px] font-semibold text-gray-900">{title}</h1>
        <p className="mt-2 text-[15px] text-gray-600">{children}</p>
      </div>
      <div className="mt-6 space-y-2.5">{actions}</div>
    </InviteShell>
  );
}


// ── The page's state ──────────────────────────────────────────────────────

interface MemberWorkspace {
  id: string;
  slug: string | null;
  name: string;
}

/** What every screen of the page reads and can do. */
interface LandingView {
  step: LandingStep;
  /** The acceptance is under way. */
  busy: boolean;
  signingOut: boolean;
  signedIn: boolean;
  workspaceName: string;
  /** The workspace's name as the acceptance answered it. */
  joinedName: string | null;
  inviteeEmail: string | null;
  userEmail: string | null;
  preview: InvitationPreview | null | undefined;
  /** The invitation's workspace among the person's own, when they are in it. */
  memberWorkspace: MemberWorkspace | null;
  join: () => void;
  signIn: (intent: 'sign-in' | 'sign-up') => void;
  signOutAndReturn: () => void;
}

/** The invitation's workspace among the person's, by the organization id in the link. */
function memberWorkspaceOf(
  memberships: readonly AuthMembership[] | undefined,
  orgId: string | undefined,
): MemberWorkspace | null {
  if (!orgId || !memberships) return null;
  const refs = memberships.map(({ organization: o }) => ({
    id: o.id,
    slug: o.slug,
    name: o.name,
    organizationId: o.organizationId ?? null,
  }));
  return findWorkspace(orgId, refs);
}

/**
 * The names the page shows. A preview that can't be read (an older backend,
 * a network error) leaves the link's own details: the acceptance answers for
 * the invitation.
 */
function shownDetails(
  preview: InvitationPreview | null | undefined,
  link: { orgName?: string; email?: string },
  fallbackName: string,
): { workspaceName: string; inviteeEmail: string | null } {
  return {
    workspaceName: preview?.workspaceName || link.orgName || fallbackName,
    inviteeEmail: preview?.inviteeEmail || link.email || null,
  };
}

function goHome() {
  window.location.assign('/');
}

function openMemberWorkspace(member: MemberWorkspace) {
  setPendingOrganization(member.id);
  window.location.assign(workspacePath(member.slug || member.id, '/'));
}

/** Back from the sign-in this page started: the person already chose to join. */
function useAcceptOnArrival(step: LandingStep, join: () => void) {
  const [acceptOnArrival] = useState(hasAcceptParam);
  const started = useRef(false);

  useEffect(() => {
    if (acceptOnArrival) dropAcceptParam();
  }, [acceptOnArrival]);

  useEffect(() => {
    if (!acceptOnArrival || started.current || step !== 'join') return;
    started.current = true;
    join();
    // `join` reads the latest state when it runs; only the step starts it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [acceptOnArrival, step]);
}

function useInvitationLanding({ invitationId, orgId, orgName, email }: InvitationLandingProps): LandingView {
  const t = getTranslations('common');
  const { isLoaded, isSignedIn, signOut } = useAuth();
  const { user } = useUser();
  const { userMemberships, setActive } = useOrganizationList({ userMemberships: true });
  const previewQuery = useInvitationPreview(invitationId);
  const accept = useAcceptInvitation();
  const [outcome, setOutcome] = useState<JoinOutcome>('idle');
  const [joinedName, setJoinedName] = useState<string | null>(null);
  const [signingOut, setSigningOut] = useState(false);

  const preview = previewQuery.isError ? undefined : previewQuery.data;
  const { workspaceName, inviteeEmail } = shownDetails(preview, { orgName, email }, t.invite.aWorkspace);
  const userEmail = user?.primaryEmailAddress?.emailAddress ?? null;
  const signedIn = Boolean(isSignedIn);

  const step = landingStep({
    authLoaded: isLoaded,
    signedIn,
    userEmail,
    preview,
    previewLoading: previewQuery.isLoading,
    inviteeEmail,
    outcome,
  });

  const join = async () => {
    setOutcome('joining');
    let joined: AcceptedInvitation;
    try {
      joined = await accept.mutateAsync(invitationId);
    } catch (err) {
      setOutcome(keptRefusal(err));
      return;
    }
    setJoinedName(joined.workspaceName || workspaceName);
    setOutcome('joined');
    await openJoinedWorkspace(joined, {
      fallbackOrgId: orgId,
      revalidate: userMemberships?.revalidate,
      setActive,
    });
  };

  useAcceptOnArrival(step, () => void join());

  const memberships = userMemberships?.data;
  const memberWorkspace = useMemo(
    () => (signedIn ? memberWorkspaceOf(memberships, orgId) : null),
    [signedIn, memberships, orgId],
  );

  return {
    step,
    busy: outcome === 'joining',
    signingOut,
    signedIn,
    workspaceName,
    joinedName,
    inviteeEmail,
    userEmail,
    preview,
    memberWorkspace,
    join: () => void join(),
    signIn: (intent) =>
      void redirectToSignIn({ intent, returnTo: returnToAccept(), loginHint: inviteeEmail ?? undefined }),
    signOutAndReturn: () => {
      setSigningOut(true);
      void signOut({ redirectUrl: `${window.location.pathname}${window.location.search}` });
    },
  };
}

// ── The screens ───────────────────────────────────────────────────────────

type ScreenProps = Readonly<{ view: LandingView }>;

const landingCopy = () => getTranslations('common').invite.landing;

/** "Go to my workspace" for someone signed in, "Go to WeldSuite" otherwise. */
function HomeButton({ signedIn }: Readonly<{ signedIn: boolean }>) {
  const copy = landingCopy();
  return (
    <Button variant="default" className={PRIMARY} onClick={goHome}>
      {signedIn ? copy.goToMyWorkspace : copy.goToWeldSuite}
    </Button>
  );
}

function JoinedScreen({ view }: ScreenProps) {
  const t = getTranslations('common');
  const name = view.joinedName ?? view.workspaceName;
  return (
    <OutcomeScreen
      icon={<StatusIcon tone="success" icon={<CheckCircle2 className="size-7" />} />}
      title={t.invite.landing.joinedTitle}
      actions={
        <p className="flex items-center justify-center gap-2 text-sm text-gray-500">
          <Loader2 className="size-4 motion-safe:animate-spin" aria-hidden="true" />
          <Trans template={t.invite.landing.openingWorkspace} values={{ workspace: name }} />
        </p>
      }
    >
      <Trans template={t.invite.successfullyJoinedNamed} values={{ workspaceName: strong(name) }} />
    </OutcomeScreen>
  );
}

function ExpiredScreen({ view }: ScreenProps) {
  const copy = landingCopy();
  const workspace = strong(view.workspaceName);
  const inviter = view.preview?.inviterName;
  return (
    <OutcomeScreen
      icon={<StatusIcon tone="warning" icon={<Clock className="size-7" />} />}
      title={copy.expiredTitle}
      actions={<HomeButton signedIn={view.signedIn} />}
    >
      {inviter ? (
        <Trans template={copy.expiredDescriptionInviter} values={{ inviter: strong(inviter), workspace }} />
      ) : (
        <Trans template={copy.expiredDescription} values={{ workspace }} />
      )}
    </OutcomeScreen>
  );
}

function RevokedScreen({ view }: ScreenProps) {
  const copy = landingCopy();
  return (
    <OutcomeScreen
      icon={<StatusIcon tone="neutral" icon={<Undo2 className="size-7" />} />}
      title={copy.revokedTitle}
      actions={<HomeButton signedIn={view.signedIn} />}
    >
      <Trans template={copy.revokedDescription} values={{ workspace: strong(view.workspaceName) }} />
    </OutcomeScreen>
  );
}

function AlreadyMemberScreen({ member, fallbackName }: Readonly<{ member: MemberWorkspace; fallbackName: string }>) {
  const copy = landingCopy();
  const name = member.name || fallbackName;
  return (
    <OutcomeScreen
      icon={<StatusIcon tone="success" icon={<UserCheck className="size-7" />} />}
      title={copy.alreadyMemberTitle.replace('{workspace}', name)}
      actions={
        <Button variant="default" className={PRIMARY} onClick={() => openMemberWorkspace(member)}>
          {copy.openWorkspace.replace('{workspace}', name)}
        </Button>
      }
    >
      <Trans template={copy.alreadyMemberDescription} values={{ workspace: strong(name) }} />
    </OutcomeScreen>
  );
}

function UsedScreen({ view }: ScreenProps) {
  const copy = landingCopy();
  if (view.memberWorkspace) {
    return <AlreadyMemberScreen member={view.memberWorkspace} fallbackName={view.workspaceName} />;
  }
  const action = view.signedIn ? (
    <Button variant="default" className={PRIMARY} onClick={goHome}>
      {copy.goToMyWorkspace}
    </Button>
  ) : (
    <Button variant="default" className={PRIMARY} onClick={() => void redirectToSignIn({ returnTo: '/' })}>
      {copy.signIn}
    </Button>
  );
  return (
    <OutcomeScreen
      icon={<StatusIcon tone="neutral" icon={<UserCheck className="size-7" />} />}
      title={copy.usedTitle}
      actions={action}
    >
      <Trans
        template={view.signedIn ? copy.usedDescription : copy.usedDescriptionSignedOut}
        values={{ workspace: strong(view.workspaceName) }}
      />
    </OutcomeScreen>
  );
}

function WrongAccountScreen({ view }: ScreenProps) {
  const copy = landingCopy();
  const invitee = view.inviteeEmail ?? '';
  return (
    <OutcomeScreen
      icon={<StatusIcon tone="warning" icon={<UserX className="size-7" />} />}
      title={copy.wrongAccountTitle}
      actions={
        <>
          <Button variant="default" className={PRIMARY} onClick={view.signOutAndReturn} disabled={view.signingOut}>
            {view.signingOut ? <Busy label={copy.signingOut} /> : copy.signOutAndUse.replace('{email}', invitee)}
          </Button>
          <Button variant="default" className={QUIET} onClick={goHome} disabled={view.signingOut}>
            {copy.goToMyWorkspace}
          </Button>
        </>
      }
    >
      <Trans
        template={copy.wrongAccountDescription}
        values={{ invitee: strong(invitee), current: strong(view.userEmail ?? '') }}
      />
    </OutcomeScreen>
  );
}

function UnverifiedScreen({ view }: ScreenProps) {
  const copy = landingCopy();
  const accountUrl = getAccountUrl();
  const address = view.userEmail ?? view.inviteeEmail ?? '';
  // WeldID confirms the address in its account settings; a customer's own
  // provider (`IDENTITY_PROVIDER=oidc`) may leave that to its administrator.
  const description = isWeldIdProvider() ? copy.unverifiedDescription : copy.unverifiedDescriptionOwnProvider;
  return (
    <OutcomeScreen
      icon={<StatusIcon tone="warning" icon={<MailWarning className="size-7" />} />}
      title={copy.unverifiedTitle}
      actions={
        <>
          {accountUrl ? (
            <Button asChild variant="default" className={PRIMARY}>
              <a href={accountUrl} target="_blank" rel="noreferrer">
                {copy.openAccount}
              </a>
            </Button>
          ) : null}
          <Button variant="default" className={accountUrl ? SECONDARY : PRIMARY} onClick={view.join}>
            {copy.tryAgain}
          </Button>
        </>
      }
    >
      <Trans template={description} values={{ email: strong(address) }} />
    </OutcomeScreen>
  );
}

/** The invitation itself: its workspace, who invited, and its details. */
function InvitationSummary({ view }: ScreenProps) {
  return (
    <>
      <InvitationHeader
        workspaceName={view.workspaceName}
        imageUrl={view.preview?.workspaceImageUrl}
        inviterName={view.preview?.inviterName}
      />
      <InvitationDetails preview={view.preview} inviteeEmail={view.inviteeEmail} />
    </>
  );
}

function SignedOutScreen({ view }: ScreenProps) {
  const copy = landingCopy();
  return (
    <InviteShell>
      <InvitationSummary view={view} />
      <div className="space-y-2.5">
        <Button variant="default" className={PRIMARY} onClick={() => view.signIn('sign-in')}>
          {copy.signInToAccept}
        </Button>
        <Button variant="default" className={SECONDARY} onClick={() => view.signIn('sign-up')}>
          {copy.createAccount}
        </Button>
      </div>
      {view.inviteeEmail ? (
        <p className="mt-4 text-center text-[13px] text-gray-500">
          <Trans template={copy.useInvitedAddress} values={{ email: strong(view.inviteeEmail) }} />
        </p>
      ) : null}
    </InviteShell>
  );
}

/** "Signed in as …, not you? Sign out" under the join button. */
function SignedInAs({ view }: ScreenProps) {
  const copy = landingCopy();
  if (!view.userEmail) return null;
  return (
    <p className="mt-4 text-center text-[13px] text-gray-500">
      <Trans template={copy.signedInAs} values={{ email: strong(view.userEmail) }} />{' '}
      <span aria-hidden="true">·</span>{' '}
      <button
        type="button"
        onClick={view.signOutAndReturn}
        disabled={view.busy || view.signingOut}
        className="font-medium text-gray-700 underline-offset-2 hover:underline disabled:opacity-50"
      >
        {copy.notYou} {copy.signOut}
      </button>
    </p>
  );
}

function JoinScreen({ view }: ScreenProps) {
  const copy = landingCopy();
  return (
    <InviteShell>
      <InvitationSummary view={view} />
      {view.step === 'failed' ? (
        <InfoBanner variant="danger" className="mb-4">
          {copy.failed}
        </InfoBanner>
      ) : null}
      <div className="space-y-2.5">
        <Button variant="default" className={PRIMARY} onClick={view.join} disabled={view.busy}>
          {view.busy ? <Busy label={copy.joining} /> : copy.join.replace('{workspace}', view.workspaceName)}
        </Button>
        <Button variant="default" className={QUIET} onClick={goHome} disabled={view.busy}>
          {copy.notNow}
        </Button>
      </div>
      <SignedInAs view={view} />
    </InviteShell>
  );
}

// ── The page ──────────────────────────────────────────────────────────────

export function InvitationLanding(props: Readonly<InvitationLandingProps>) {
  const view = useInvitationLanding(props);
  switch (view.step) {
    case 'loading':
      return <PageLoader label={landingCopy().loading} />;
    case 'joined':
      return <JoinedScreen view={view} />;
    case 'expired':
      return <ExpiredScreen view={view} />;
    case 'revoked':
      return <RevokedScreen view={view} />;
    case 'used':
      return <UsedScreen view={view} />;
    case 'wrong-account':
      return <WrongAccountScreen view={view} />;
    case 'unverified':
      return <UnverifiedScreen view={view} />;
    case 'signed-out':
      return <SignedOutScreen view={view} />;
    case 'join':
    case 'failed':
      return <JoinScreen view={view} />;
  }
}
