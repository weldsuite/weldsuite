import { useEffect, useId, useState, type FormEvent } from 'react';
import { CheckCircle2, Terminal } from 'lucide-react';
import { Button } from '@weldsuite/ui/components/button';
import { InfoBanner } from '@weldsuite/ui/components/info-banner';
import { Input } from '@weldsuite/ui/components/input';
import { Label } from '@weldsuite/ui/components/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@weldsuite/ui/components/select';
import { useApproveCliLogin } from '@/hooks/queries/use-user-apps-queries';
import { useOrganization, useOrganizationList, useUser } from '@/lib/auth';
import { useI18n } from '@/lib/i18n/provider';
import { useSearchParams } from '@/lib/router';
import { formatCliCode } from './format-code';

/**
 * The browser half of `weld login`: the CLI opens this page with the code its
 * terminal shows, the member checks it and authorizes, and the server mints
 * the CLI a personal key in the active workspace.
 */
export default function CliAuthPage() {
  const { t } = useI18n();
  const copy = t.weldapps.cliAuth;
  const searchParams = useSearchParams();
  const { organization } = useOrganization();
  const { user } = useUser();
  const { setActive, userMemberships } = useOrganizationList({ userMemberships: true });
  const approve = useApproveCliLogin();
  const [code, setCode] = useState(() => formatCliCode(searchParams.get('code') ?? ''));
  const codeId = useId();
  const hintId = useId();
  const workspaceId = useId();

  useEffect(() => {
    document.title = copy.pageTitle;
  }, [copy.pageTitle]);

  const workspaces = userMemberships.data ?? [];
  const email = user?.primaryEmailAddress?.emailAddress ?? null;
  const done = approve.isSuccess;

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (approve.isPending || done) return;
    approve.mutate(code);
  }

  function switchWorkspace(id: string) {
    if (!setActive || id === organization?.id) return;
    const returnTo = `/cli-auth?code=${encodeURIComponent(code)}`;
    void setActive({ organization: id, returnTo });
  }

  return (
    <main className="flex min-h-dvh items-center justify-center bg-background px-4 py-8">
      <div className="w-full max-w-md rounded-xl border border-border bg-card p-6 shadow-sm">
        <div className="mb-5 flex items-start gap-3">
          <span className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-muted text-muted-foreground">
            <Terminal aria-hidden className="size-5" />
          </span>
          <div className="space-y-1">
            <h1 className="text-lg font-semibold text-foreground">{copy.title}</h1>
            <p className="text-sm text-muted-foreground">{copy.description}</p>
          </div>
        </div>

        <form className="space-y-5" onSubmit={submit}>
          <div className="space-y-1.5">
            <Label htmlFor={codeId}>{copy.codeLabel}</Label>
            <Input
              id={codeId}
              name="userCode"
              value={code}
              onChange={(event) => setCode(formatCliCode(event.target.value))}
              required
              pattern="[A-Z0-9]{4}-[A-Z0-9]{4}"
              maxLength={9}
              autoComplete="one-time-code"
              autoCapitalize="characters"
              autoCorrect="off"
              spellCheck={false}
              enterKeyHint="done"
              aria-describedby={hintId}
              readOnly={done}
              className="font-mono text-lg tracking-widest"
            />
            <p id={hintId} className="text-xs text-muted-foreground">
              {copy.codeHint}
            </p>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor={workspaceId}>{copy.workspaceLabel}</Label>
            {workspaces.length > 1 && setActive && !done ? (
              <Select value={organization?.id ?? ''} onValueChange={switchWorkspace}>
                <SelectTrigger id={workspaceId} className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {workspaces.map((membership) => (
                    <SelectItem key={membership.organization.id} value={membership.organization.id}>
                      {membership.organization.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            ) : (
              <p id={workspaceId} className="text-sm font-medium text-foreground">
                {organization?.name ?? '—'}
              </p>
            )}
            {email ? <p className="text-xs text-muted-foreground">{copy.signedInAs.replace('{email}', email)}</p> : null}
          </div>

          <div role="status" aria-live="polite">
            {done ? (
              <InfoBanner variant="success" title={copy.doneTitle} icon={CheckCircle2}>
                {copy.doneDescription}
              </InfoBanner>
            ) : null}
            {approve.isError ? (
              <InfoBanner variant="danger" title={copy.errorTitle}>
                {approve.error instanceof Error && approve.error.message ? approve.error.message : copy.errorFallback}
              </InfoBanner>
            ) : null}
          </div>

          {done ? null : (
            <Button type="submit" className="w-full" disabled={approve.isPending}>
              {approve.isPending ? copy.authorizing : copy.authorize}
            </Button>
          )}
        </form>
      </div>
    </main>
  );
}
