/**
 * The invitation screens, without an invitation behind them: the provider
 * invite page (`provider-invite.tsx`, ADR SEC-016) renders them.
 */

import { useEffect, useRef } from 'react';
import { Loader2, Check, Lock, Mail, User } from 'lucide-react';
import { Button } from '@weldsuite/ui/components/button';
import { getTranslations } from '@/lib/i18n';
import { WEBSITE_URL } from '@/lib/constants/legal';
import { OnboardingFrame } from '../onboarding/components/onboarding-frame';
import {
  meetsPasswordPolicy,
  passwordRequirements,
  type PasswordPolicy,
} from '../auth/components/password-requirements';

export function InviteErrorBanner({ error }: Readonly<{ error: string | null }>) {
  if (!error) return null;
  return (
    <div className="mb-4 p-3 bg-red-50 border border-red-200 rounded-xl text-sm text-red-600">
      {error}
    </div>
  );
}

export function LoadingLabel({
  isLoading,
  loadingLabel,
  label,
}: Readonly<{ isLoading: boolean; loadingLabel: string; label: string }>) {
  if (!isLoading) return <>{label}</>;
  return (
    <>
      <Loader2 className="h-4 w-4 animate-spin" />
      {loadingLabel}
    </>
  );
}

/** The invitation's workspace, with a coloured label saying where it stands. */
function InvitationRow({
  name,
  status,
  tone,
}: Readonly<{ name: string; status: string; tone: 'expired' | 'accepted' }>) {
  const t = getTranslations('common');
  const toneClass = tone === 'expired' ? 'bg-amber-500/15 text-amber-500' : 'bg-primary/15 text-primary';
  return (
    <div className="mt-8 flex w-full items-center gap-3 rounded-xl border bg-card px-4 py-3 text-left">
      <div className="min-w-0 flex-1">
        <p className="text-xs text-muted-foreground">{t.invite.invitationTo}</p>
        <p className="truncate text-sm font-medium text-foreground">{name}</p>
      </div>
      <span className={`shrink-0 rounded-[6px] px-1.5 py-0.5 text-xs font-medium ${toneClass}`}>{status}</span>
    </div>
  );
}

export interface PasswordRequiredViewProps {
  inviteeEmail: string | null;
  inviteeName: string | null;
  error: string | null;
  password: string;
  confirmPassword: string;
  isLoading: boolean;
  /**
   * The identity provider's rules, shown as a checklist under the field.
   * Without them: eight characters, as a hint.
   */
  passwordPolicy?: PasswordPolicy;
  onPasswordChange: (value: string) => void;
  onConfirmPasswordChange: (value: string) => void;
  onSubmit: (e: React.FormEvent) => void;
}

/** "Complete your account": the invitee's first password, typed twice. */
export function PasswordRequiredView({
  inviteeEmail,
  inviteeName,
  error,
  password,
  confirmPassword,
  isLoading,
  passwordPolicy,
  onPasswordChange,
  onConfirmPasswordChange,
  onSubmit,
}: Readonly<PasswordRequiredViewProps>) {
  const t = getTranslations('common');
  const passwordInputRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    passwordInputRef.current?.focus();
  }, []);
  const passwordOk = passwordPolicy ? meetsPasswordPolicy(password, passwordPolicy) : password.length >= 8;
  // The first rule a typed password misses; nothing before the person types.
  let passwordShortfall: string | undefined;
  if (password && !passwordOk) {
    passwordShortfall = passwordPolicy
      ? passwordRequirements(password, passwordPolicy).find((requirement) => !requirement.met)?.label
      : t.invite.passwordHint;
  }
  return (
    <div className="min-h-screen bg-white flex relative">
      <div className="flex-1 flex flex-col justify-center px-8 py-12 lg:px-16">
        <div className="w-full max-w-[448px] mx-auto">
          <div className="mb-[32px]">
            <h1 className="text-[26px] font-semibold text-gray-900 mb-2">
              {t.invite.completeYourAccount}
            </h1>
            <p className="text-gray-600">
              {t.invite.setPasswordSubtitle}
            </p>
          </div>

          {/* Show invitation details */}
          <div className="mb-6 p-4 bg-gray-50 rounded-xl space-y-3">
            {inviteeEmail && (
              <div className="flex items-center gap-3">
                <Mail className="h-4 w-4 text-gray-400" />
                <span className="text-sm text-gray-900">{inviteeEmail}</span>
              </div>
            )}
            {inviteeName && (
              <div className="flex items-center gap-3">
                <User className="h-4 w-4 text-gray-400" />
                <span className="text-sm text-gray-900">{inviteeName}</span>
              </div>
            )}
          </div>

          <InviteErrorBanner error={error} />

          <form onSubmit={onSubmit} className="space-y-[20px]">
            {/* The account a password manager saves the new password for. */}
            {inviteeEmail && (
              <input type="email" name="username" autoComplete="username" value={inviteeEmail} readOnly hidden />
            )}
            <div>
              <label htmlFor="password" className="mb-2 block text-sm font-medium text-gray-900">
                {t.invite.passwordLabel}
              </label>
              <div className="relative">
                <Lock className="absolute left-3.5 top-1/2 -translate-y-1/2 h-[17px] w-[17px] text-gray-400 pointer-events-none" />
                <input
                  id="password"
                  ref={passwordInputRef}
                  type="password"
                  autoComplete="new-password"
                  placeholder={t.invite.passwordPlaceholder}
                  value={password}
                  onChange={(e) => onPasswordChange(e.target.value)}
                  required
                  disabled={isLoading}
                  className="w-full pl-10 h-[40px] border border-gray-300 bg-white text-gray-900 text-[14px] rounded-lg focus:border-gray-400 focus:outline-none"
                />
              </div>
              {passwordShortfall && <p className="text-xs text-gray-500 mt-1">{passwordShortfall}</p>}
            </div>

            <div>
              <label htmlFor="confirmPassword" className="mb-2 block text-sm font-medium text-gray-900">
                {t.invite.confirmPasswordLabel}
              </label>
              <div className="relative">
                <Lock className="absolute left-3.5 top-1/2 -translate-y-1/2 h-[17px] w-[17px] text-gray-400 pointer-events-none" />
                <input
                  id="confirmPassword"
                  type="password"
                  autoComplete="new-password"
                  placeholder={t.invite.confirmPasswordPlaceholder}
                  value={confirmPassword}
                  onChange={(e) => onConfirmPasswordChange(e.target.value)}
                  required
                  disabled={isLoading}
                  className="w-full pl-10 h-[40px] border border-gray-300 bg-white text-gray-900 text-[14px] rounded-lg focus:border-gray-400 focus:outline-none"
                />
              </div>
              {confirmPassword && password !== confirmPassword && (
                <p className="text-xs text-red-500 mt-1">{t.invite.passwordsDoNotMatch}</p>
              )}
            </div>

            <Button
              type="submit"
              variant="ghost"
              disabled={isLoading || !passwordOk || password !== confirmPassword}
              className="w-full h-[42px] rounded-lg bg-black hover:bg-black/90 text-white text-[14px] font-medium disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center gap-2"
            >
              <LoadingLabel isLoading={isLoading} loadingLabel={t.invite.creatingAccount} label={t.invite.joinWorkspace} />
            </Button>
          </form>
        </div>
      </div>
    </div>
  );
}

/** Shown for a moment after joining, while the workspace opens. */
export function SuccessView({ orgName }: Readonly<{ orgName?: string }>) {
  const t = getTranslations('common');
  const name = orgName?.trim();
  return (
    <OnboardingFrame>
      <div className="flex w-full max-w-sm flex-col items-center text-center">
        <div className="flex size-12 items-center justify-center rounded-full bg-primary/15">
          <Check aria-hidden="true" strokeWidth={2.5} className="size-6 text-primary" />
        </div>
        <h1 className="mt-6 text-2xl font-semibold tracking-tight text-foreground">{t.invite.joinedTitle}</h1>
        <p role="status" className="mt-2 text-sm text-muted-foreground">
          {name ? t.invite.joinedOpeningNamed.replace('{workspaceName}', name) : t.invite.joinedOpening}
        </p>
      </div>
    </OnboardingFrame>
  );
}

/** The invitation link's code has expired: a new invitation is the only way in. */
export function ExpiredView({ orgName }: Readonly<{ orgName?: string }>) {
  const t = getTranslations('common');
  const name = orgName?.trim();
  return (
    <OnboardingFrame>
      <div className="flex w-full max-w-sm flex-col items-center text-center">
        <h1 className="text-2xl font-semibold tracking-tight text-foreground">{t.invite.expiredHeading}</h1>
        <p className="mt-2 text-sm text-muted-foreground">{t.invite.expiredAskAdmin}</p>
        {name && <InvitationRow name={name} status={t.invite.expiredBadge} tone="expired" />}
        <Button variant="outline" className={name ? 'mt-6 w-full' : 'mt-8'} asChild>
          <a href={WEBSITE_URL}>{t.invite.backToWebsite}</a>
        </Button>
      </div>
    </OnboardingFrame>
  );
}

/** The invitation was accepted before: signing in is the way in. */
export function AlreadyUsedView({ orgName, onSignIn }: Readonly<{ orgName?: string; onSignIn: () => void }>) {
  const t = getTranslations('common');
  const name = orgName?.trim();
  return (
    <OnboardingFrame>
      <div className="flex w-full max-w-sm flex-col items-center text-center">
        <h1 className="text-2xl font-semibold tracking-tight text-foreground">{t.invite.usedHeading}</h1>
        <p className="mt-2 text-sm text-muted-foreground">{t.invite.usedHint}</p>
        {name && <InvitationRow name={name} status={t.invite.acceptedBadge} tone="accepted" />}
        <Button onClick={onSignIn} className={name ? 'mt-6 w-full' : 'mt-8'}>
          {t.invite.signInButton}
        </Button>
      </div>
    </OnboardingFrame>
  );
}
