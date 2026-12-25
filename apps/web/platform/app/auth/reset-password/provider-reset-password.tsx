/**
 * `/auth/reset-password` on an OIDC provider. Where WeldSuite renders the
 * sign-in screens itself (`auth.signIn: "platform"` in `/config.json`, ADR
 * SEC-016), the screen Global shows over `/api/sign-in/password-reset/confirm`;
 * elsewhere the provider's own page.
 *
 * Reached from "Enter reset code" (`?email=…`) or from the link in the
 * provider's email (`?userId=…&code=…`), which fills the code in. For an
 * account whose login is one of our own addresses (`&with=recovery-code`) it
 * takes the recovery code from sign-up instead, and shows the next one.
 */

import { useEffect, useState } from 'react';
import { usesPlatformSignIn } from '@/lib/auth';
import {
  confirmPasswordReset,
  loadPasswordPolicy,
  requestPasswordReset,
  resetPasswordWithRecoveryCode,
} from '@/lib/auth/oidc/sign-in-api';
import { getTranslations } from '@/lib/i18n';
import { useRouter, useSearchParams } from '@/lib/router';
import { HostedSignInRedirect } from '@/components/auth/identity-provider-screens';
import {
  DEFAULT_PASSWORD_POLICY,
  meetsPasswordPolicy,
  type PasswordPolicy,
} from '../components/password-requirements';
import { ResetPasswordFormView } from '../components/password-views';
import { RecoveryCodeView } from '../components/recovery-code-view';
import { signInErrorCode, signInErrorMessage } from '../components/provider-sign-in';

/** The `/auth/reset-password` page. */
export function ProviderResetPasswordPage() {
  return usesPlatformSignIn() ? <PlatformResetPasswordPage /> : <HostedSignInRedirect />;
}

function PlatformResetPasswordPage() {
  const t = getTranslations('common');
  const router = useRouter();
  const searchParams = useSearchParams();
  const email = searchParams.get('email') ?? undefined;
  const userId = searchParams.get('userId') ?? undefined;
  const recoveryEmail = searchParams.get('with') === 'recovery-code' ? email : undefined;
  const [nextRecoveryCode, setNextRecoveryCode] = useState<string | null>(null);
  const [code, setCode] = useState(searchParams.get('code') ?? '');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [policy, setPolicy] = useState<PasswordPolicy>(DEFAULT_PASSWORD_POLICY);
  const [error, setError] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(false);

  // The provider's own rules for the checklist; Global's until they arrive.
  useEffect(() => {
    let current = true;
    loadPasswordPolicy()
      .then((loaded) => {
        if (current) setPolicy(loaded);
      })
      .catch(() => undefined);
    return () => {
      current = false;
    };
  }, []);

  // Nobody to reset the password of: ask for the address first.
  const anonymous = !email && !userId;
  useEffect(() => {
    if (anonymous) window.location.replace('/auth/forgot-password');
  }, [anonymous]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!meetsPasswordPolicy(password, policy)) {
      setError(t.auth.resetPassword.passwordDoesNotMeetRequirements);
      return;
    }
    if (password !== confirmPassword) {
      setError(t.auth.resetPassword.passwordsDoNotMatch);
      return;
    }
    setError(null);
    setIsLoading(true);
    try {
      if (recoveryEmail) {
        const { recoveryCode } = await resetPasswordWithRecoveryCode({ email: recoveryEmail, code: code.trim(), password });
        if (recoveryCode) {
          setNextRecoveryCode(recoveryCode);
          return;
        }
        window.location.replace('/auth/login');
        return;
      }
      await confirmPasswordReset({ email, userId, code: code.trim(), password });
      // Sign in with the new password; stays busy while the browser leaves.
      window.location.replace('/auth/login');
    } catch (err) {
      setError(signInErrorMessage(
          signInErrorCode(err),
          recoveryEmail ? t.auth.resetPassword.recovery.invalidCode : t.auth.resetPassword.invalidCode,
        ));
      setIsLoading(false);
    }
  };

  /** For whoever still reads the mailbox on another device. */
  const emailInstead = async (address: string) => {
    setError(null);
    setIsLoading(true);
    try {
      await requestPasswordReset(address);
      setCode('');
      router.replace(`/auth/reset-password?email=${encodeURIComponent(address)}`);
    } catch (err) {
      setError(signInErrorMessage(signInErrorCode(err), t.auth.identityProvider.failed));
    }
    setIsLoading(false);
  };

  if (recoveryEmail && nextRecoveryCode) {
    return (
      <RecoveryCodeView
        email={recoveryEmail}
        code={nextRecoveryCode}
        replaced
        onContinue={() => window.location.replace('/auth/login')}
      />
    );
  }

  return (
    <ResetPasswordFormView
      code={code}
      password={password}
      confirmPassword={confirmPassword}
      error={error}
      isLoading={isLoading}
      isLoaded={!anonymous}
      passwordPolicy={policy}
      numericCode={false}
      recovery={recoveryEmail ? { email: recoveryEmail, onEmailInstead: () => void emailInstead(recoveryEmail) } : undefined}
      onCodeChange={setCode}
      onPasswordChange={setPassword}
      onConfirmPasswordChange={setConfirmPassword}
      onSubmit={(e) => void handleSubmit(e)}
    />
  );
}
