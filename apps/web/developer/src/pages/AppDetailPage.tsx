import { useState, type Dispatch, type FormEvent, type SetStateAction } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { ArrowLeft, Check, Copy, ExternalLink, Loader2, Trash2 } from 'lucide-react';
import { useDeveloperI18n } from '@/lib/i18n';
import { platformAppUrl, platformManageUrl } from '@/lib/public-env';
import { cn, formatBytes, formatDate } from '@/lib/utils';
import { useCanDevelopApps, useCanPublishApps } from '@/hooks/use-permissions';
import {
  useCreateUserAppOauthClient,
  useDeleteUserApp,
  useSubmitUserApp,
  useUpdateUserApp,
  useUserApp,
  useUserAppOauthClient,
  useUserAppVersions,
  type UserApp,
  type UserAppOauthClient,
  type UserAppReviewStatus,
  type UserAppVersion,
} from '@/hooks/use-user-apps';
import { AppLogoField } from '@/components/app-logo-field';

function CodeBlock({ children }: Readonly<{ children: string }>) {
  const [copied, setCopied] = useState(false);
  const { t } = useDeveloperI18n();
  return (
    <div className="relative overflow-hidden rounded-lg bg-[var(--code-bg)] text-[var(--code-fg)]">
      <pre className="overflow-x-auto p-4 text-xs leading-relaxed">{children}</pre>
      <button
        type="button"
        className="absolute right-2 top-2 inline-flex items-center gap-1 rounded-md bg-white/10 px-2 py-1 text-[11px] text-white/80 hover:bg-white/20"
        onClick={async () => {
          await navigator.clipboard.writeText(children);
          setCopied(true);
          setTimeout(() => setCopied(false), 1500);
        }}
      >
        {copied ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
        {copied ? t.detail.copied : t.detail.copy}
      </button>
    </div>
  );
}

type DeveloperT = ReturnType<typeof useDeveloperI18n>['t'];
type SetNullableString = Dispatch<SetStateAction<string | null>>;

const FIELD_CLASS =
  'w-full rounded-md border border-input bg-background px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-ring';

const DEPLOY_SNIPPET = [
  'export WELD_API_KEY=wsk_...',
  'cd your-app',
  '# bump version in weldapp.json',
  'weld app deploy --changelog "What changed"',
].join('\n');

function errorMessage(err: unknown, fallback: string): string {
  return err instanceof Error ? err.message : fallback;
}

function reviewStatusLabel(status: UserAppReviewStatus, apps: DeveloperT['apps']): string {
  switch (status) {
    case 'draft':
      return apps.statusDraft;
    case 'submitted':
      return apps.statusSubmitted;
    case 'approved':
      return apps.statusApproved;
    default:
      return apps.statusRejected;
  }
}

function AppHeader({ app }: Readonly<{ app: UserApp }>) {
  const { t, format } = useDeveloperI18n();
  return (
    <header className="border-b border-border px-6 py-5">
      <Link
        to="/apps"
        className="mb-3 inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
      >
        <ArrowLeft className="h-4 w-4" />
        {t.detail.back}
      </Link>
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold tracking-tight">{app.name}</h1>
          <p className="mt-1 font-mono text-xs text-muted-foreground">{app.code}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <a
            href={platformAppUrl(app.code)}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1.5 rounded-md border border-border px-3 py-2 text-sm hover:bg-muted"
          >
            <ExternalLink className="h-4 w-4" />
            {t.detail.openInPlatform}
          </a>
          <a
            href={platformManageUrl()}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1.5 rounded-md border border-border px-3 py-2 text-sm hover:bg-muted"
          >
            {t.detail.openManage}
          </a>
        </div>
      </div>
      <p className="mt-2 text-xs text-muted-foreground">
        {format(t.detail.previewHint, { code: app.code })}
      </p>
    </header>
  );
}

function FeedbackMessage({
  message,
  error,
}: Readonly<{ message: string | null; error: string | null }>) {
  if (!message && !error) return null;
  return (
    <p className={cn('text-sm', error ? 'text-destructive' : 'text-primary')}>{error ?? message}</p>
  );
}

function DeploySection() {
  const { t } = useDeveloperI18n();
  return (
    <section className="space-y-3">
      <h2 className="text-sm font-semibold uppercase tracking-wide text-muted-foreground">
        {t.detail.deployTitle}
      </h2>
      <p className="max-w-2xl text-sm text-muted-foreground">{t.detail.deployIntro}</p>
      <CodeBlock>{DEPLOY_SNIPPET}</CodeBlock>
      <p className="text-xs text-muted-foreground">
        <Link to="/getting-started" className="text-primary hover:underline">
          {t.nav.gettingStarted}
        </Link>
      </p>
    </section>
  );
}

interface MetadataSectionProps {
  app: UserApp;
  setMessage: SetNullableString;
  setError: SetNullableString;
}

function MetadataSection({ app, setMessage, setError }: Readonly<MetadataSectionProps>) {
  const { t } = useDeveloperI18n();
  const updateMutation = useUpdateUserApp();

  const [name, setName] = useState<string | null>(null);
  const [description, setDescription] = useState<string | null>(null);
  const [icon, setIcon] = useState<string | null>(null);
  const [category, setCategory] = useState<string | null>(null);

  const displayName = name ?? app.name;
  const displayDescription = description ?? app.description ?? '';
  const displayIcon = icon ?? app.icon ?? '';
  const displayCategory = category ?? app.category ?? '';

  const onSave = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setMessage(null);
    try {
      await updateMutation.mutateAsync({
        id: app.id,
        data: {
          name: displayName.trim(),
          description: displayDescription.trim() || undefined,
          icon: displayIcon.trim() || undefined,
          category: displayCategory.trim() || undefined,
        },
      });
      setMessage(t.detail.saveSuccess);
    } catch (err) {
      setError(errorMessage(err, t.detail.saveError));
    }
  };

  const onLogoChange = async (next: string) => {
    setIcon(next);
    setError(null);
    setMessage(null);
    try {
      await updateMutation.mutateAsync({
        id: app.id,
        data: { icon: next.trim() || 'Puzzle' },
      });
      setMessage(t.detail.saveSuccess);
    } catch (err) {
      setError(errorMessage(err, t.detail.saveError));
    }
  };

  return (
    <section>
      <h2 className="mb-3 text-sm font-semibold uppercase tracking-wide text-muted-foreground">
        {t.detail.metadata}
      </h2>
      <form onSubmit={onSave} className="max-w-lg space-y-3">
        <label className="block space-y-1">
          <span className="text-sm font-medium">{t.create.nameLabel}</span>
          <input
            className={FIELD_CLASS}
            value={displayName}
            onChange={(e) => setName(e.target.value)}
          />
        </label>
        <label className="block space-y-1">
          <span className="text-sm font-medium">{t.create.descriptionLabel}</span>
          <textarea
            className={FIELD_CLASS}
            rows={3}
            value={displayDescription}
            onChange={(e) => setDescription(e.target.value)}
          />
        </label>
        <label className="block space-y-1">
          <span className="text-sm font-medium">{t.create.categoryLabel}</span>
          <input
            className={FIELD_CLASS}
            value={displayCategory}
            onChange={(e) => setCategory(e.target.value)}
          />
        </label>
        <AppLogoField
          appId={app.id}
          value={displayIcon}
          onChange={onLogoChange}
          disabled={updateMutation.isPending}
        />
        <div className="flex flex-wrap items-center gap-3 text-xs text-muted-foreground">
          <span>
            {app.visibility === 'public' ? t.apps.visibilityPublic : t.apps.visibilityPrivate}
          </span>
          <span>·</span>
          <span>{reviewStatusLabel(app.reviewStatus, t.apps)}</span>
          <span>·</span>
          <span>
            {t.apps.columnInstalls}: {app.installCount}
          </span>
        </div>
        {app.reviewNotes ? (
          <p className="rounded-md bg-muted px-3 py-2 text-xs">
            <span className="font-medium">{t.detail.reviewNotes}: </span>
            {app.reviewNotes}
          </p>
        ) : null}
        <button
          type="submit"
          disabled={updateMutation.isPending}
          className="inline-flex items-center gap-2 rounded-md bg-primary px-3 py-2 text-sm font-medium text-primary-foreground disabled:opacity-60"
        >
          {updateMutation.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
          {t.detail.save}
        </button>
      </form>
    </section>
  );
}

function ListingLinks({ app }: Readonly<{ app: UserApp }>) {
  const { t, format } = useDeveloperI18n();
  return (
    <ul className="space-y-1 text-sm text-muted-foreground">
      {app.websiteUrl ? (
        <li>
          {t.detail.listingWebsite}{' '}
          <a className="text-primary hover:underline" href={app.websiteUrl} target="_blank" rel="noreferrer">
            {app.websiteUrl}
          </a>
        </li>
      ) : null}
      {app.privacyUrl ? (
        <li>
          {t.detail.listingPrivacy}{' '}
          <a className="text-primary hover:underline" href={app.privacyUrl} target="_blank" rel="noreferrer">
            {app.privacyUrl}
          </a>
        </li>
      ) : null}
      {app.screenshots?.length ? (
        <li>{format(t.detail.listingScreenshots, { count: app.screenshots.length })}</li>
      ) : null}
    </ul>
  );
}

function ListingSection({ app }: Readonly<{ app: UserApp }>) {
  const { t } = useDeveloperI18n();
  const hasListing = !!app.websiteUrl || !!app.privacyUrl || !!app.screenshots?.length;
  return (
    <section>
      <h2 className="mb-2 text-sm font-semibold uppercase tracking-wide text-muted-foreground">
        {t.detail.listingTitle}
      </h2>
      {hasListing ? <ListingLinks app={app} /> : (
        <p className="text-sm text-muted-foreground">{t.detail.listingEmpty}</p>
      )}
    </section>
  );
}

/** A version's status as the backend stores it, in words; an unknown one as it is. */
function versionStatusLabel(status: string, detail: DeveloperT['detail']): string {
  switch (status) {
    case 'draft':
      return detail.versionDraft;
    case 'submitted':
      return detail.versionSubmitted;
    case 'published':
      return detail.versionPublished;
    case 'superseded':
      return detail.versionSuperseded;
    default:
      return status;
  }
}

function VersionsTable({ versions }: Readonly<{ versions: UserAppVersion[] }>) {
  const { t, language } = useDeveloperI18n();
  return (
    <div className="overflow-hidden rounded-lg border border-border">
      <table className="w-full text-left text-sm">
        <thead className="bg-muted/50 text-xs text-muted-foreground">
          <tr>
            <th className="px-4 py-2 font-medium">{t.detail.columnVersion}</th>
            <th className="px-4 py-2 font-medium">{t.detail.columnStatus}</th>
            <th className="px-4 py-2 font-medium">{t.detail.columnDate}</th>
            <th className="px-4 py-2 font-medium">{t.detail.columnSize}</th>
          </tr>
        </thead>
        <tbody>
          {versions.map((v) => (
            <tr key={`${v.version}-${v.createdAt}`} className="border-t border-border">
              <td className="px-4 py-2 font-mono text-xs">{v.version}</td>
              <td className="px-4 py-2">{versionStatusLabel(v.status, t.detail)}</td>
              <td className="px-4 py-2 text-muted-foreground">{formatDate(v.createdAt, language)}</td>
              <td className="px-4 py-2 text-muted-foreground">{formatBytes(v.bundleSize, language)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

interface VersionsProps {
  versions: UserAppVersion[] | undefined;
  loading: boolean;
}

function VersionsBody({ versions, loading }: Readonly<VersionsProps>) {
  const { t } = useDeveloperI18n();
  if (loading) {
    return <p className="text-sm text-muted-foreground">{t.shell.loading}</p>;
  }
  if (!versions || versions.length === 0) {
    return (
      <div className="rounded-lg border border-dashed border-border p-6">
        <p className="text-sm font-medium">{t.detail.versionsEmpty}</p>
        <p className="mt-1 text-xs text-muted-foreground">{t.detail.versionsEmptyHint}</p>
      </div>
    );
  }
  return <VersionsTable versions={versions} />;
}

function VersionsSection({ versions, loading }: Readonly<VersionsProps>) {
  const { t } = useDeveloperI18n();
  return (
    <section>
      <h2 className="mb-3 text-sm font-semibold uppercase tracking-wide text-muted-foreground">
        {t.detail.versions}
      </h2>
      <VersionsBody versions={versions} loading={loading} />
    </section>
  );
}

interface OauthSectionProps {
  appId: string;
  oauthClient: UserAppOauthClient | null | undefined;
  setError: SetNullableString;
}

function OauthSection({ appId, oauthClient, setError }: Readonly<OauthSectionProps>) {
  const { t } = useDeveloperI18n();
  const oauthMutation = useCreateUserAppOauthClient();
  const [oauthSecret, setOauthSecret] = useState<{ clientId: string; clientSecret: string } | null>(
    null,
  );

  const onOauth = async () => {
    setError(null);
    try {
      const created = await oauthMutation.mutateAsync(appId);
      setOauthSecret(created);
    } catch (err) {
      setError(errorMessage(err, t.detail.saveError));
    }
  };

  return (
    <section className="space-y-3">
      <h2 className="text-sm font-semibold uppercase tracking-wide text-muted-foreground">
        {t.detail.oauthTitle}
      </h2>
      <p className="text-sm text-muted-foreground">{t.detail.oauthDescription}</p>
      {oauthClient?.clientId ? (
        <p className="font-mono text-xs">
          {t.detail.oauthClientId}: {oauthClient.clientId}
        </p>
      ) : (
        <p className="text-sm text-muted-foreground">{t.detail.oauthNone}</p>
      )}
      <button
        type="button"
        onClick={onOauth}
        disabled={oauthMutation.isPending}
        className="inline-flex items-center gap-2 rounded-md border border-border px-3 py-2 text-sm hover:bg-muted disabled:opacity-60"
      >
        {oauthMutation.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
        {oauthClient?.clientId ? t.detail.oauthRotate : t.detail.oauthCreate}
      </button>
      {oauthSecret ? (
        <div className="rounded-lg border border-border bg-muted/40 p-4">
          <p className="text-sm font-medium">{t.detail.oauthSecretTitle}</p>
          <p className="mt-1 text-xs text-muted-foreground">{t.detail.oauthSecretHint}</p>
          <p className="mt-3 font-mono text-xs break-all">{oauthSecret.clientSecret}</p>
          <button
            type="button"
            className="mt-3 text-sm text-primary hover:underline"
            onClick={() => setOauthSecret(null)}
          >
            {t.detail.oauthDone}
          </button>
        </div>
      ) : null}
    </section>
  );
}

interface SubmitReviewSectionProps {
  app: UserApp;
  canPublish: boolean;
  setMessage: SetNullableString;
  setError: SetNullableString;
}

function SubmitReviewSection({
  app,
  canPublish,
  setMessage,
  setError,
}: Readonly<SubmitReviewSectionProps>) {
  const { t } = useDeveloperI18n();
  const submitMutation = useSubmitUserApp();
  const [submitNotes, setSubmitNotes] = useState('');

  if (!canPublish || app.reviewStatus === 'submitted' || app.reviewStatus === 'approved') {
    return null;
  }

  const onSubmitReview = async () => {
    setError(null);
    setMessage(null);
    try {
      await submitMutation.mutateAsync({ id: app.id, notes: submitNotes || undefined });
      setMessage(t.detail.submitSuccess);
      setSubmitNotes('');
    } catch (err) {
      setError(errorMessage(err, t.detail.submitError));
    }
  };

  return (
    <section className="space-y-3">
      <h2 className="text-sm font-semibold uppercase tracking-wide text-muted-foreground">
        {t.detail.submitReview}
      </h2>
      <label className="block max-w-lg space-y-1">
        <span className="text-sm font-medium">{t.detail.submitNotesLabel}</span>
        <textarea
          className={FIELD_CLASS}
          rows={2}
          value={submitNotes}
          onChange={(e) => setSubmitNotes(e.target.value)}
          placeholder={t.detail.submitNotesPlaceholder}
        />
      </label>
      <button
        type="button"
        onClick={onSubmitReview}
        disabled={submitMutation.isPending}
        className="inline-flex items-center gap-2 rounded-md bg-primary px-3 py-2 text-sm font-medium text-primary-foreground disabled:opacity-60"
      >
        {submitMutation.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
        {t.detail.submitReview}
      </button>
    </section>
  );
}

function DeleteSection({
  app,
  setError,
}: Readonly<{ app: UserApp; setError: SetNullableString }>) {
  const navigate = useNavigate();
  const { t, format } = useDeveloperI18n();
  const deleteMutation = useDeleteUserApp();

  const onDelete = async () => {
    if (!window.confirm(format(t.detail.deleteConfirm, { name: app.name }))) return;
    try {
      await deleteMutation.mutateAsync(app.id);
      navigate('/apps');
    } catch (err) {
      setError(errorMessage(err, t.detail.deleteError));
    }
  };

  return (
    <section className="border-t border-border pt-6">
      <button
        type="button"
        onClick={onDelete}
        disabled={deleteMutation.isPending}
        className="inline-flex items-center gap-2 rounded-md border border-destructive/40 px-3 py-2 text-sm text-destructive hover:bg-destructive/10 disabled:opacity-60"
      >
        <Trash2 className="h-4 w-4" />
        {t.detail.deleteApp}
      </button>
    </section>
  );
}

export function AppDetailPage() {
  const { id = '' } = useParams();
  const { t } = useDeveloperI18n();
  const { canDevelop, isLoading: permissionsLoading } = useCanDevelopApps();
  const canPublish = useCanPublishApps();

  const { data: app, isLoading } = useUserApp(id, !!id && canDevelop);
  const { data: versions, isLoading: versionsLoading } = useUserAppVersions(id, !!id && canDevelop);
  const { data: oauthClient } = useUserAppOauthClient(id, !!id && canDevelop);

  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  if (permissionsLoading || isLoading) {
    return (
      <div className="flex flex-1 items-center justify-center text-sm text-muted-foreground">
        {t.shell.loading}
      </div>
    );
  }

  if (!canDevelop || !app) {
    return (
      <div className="p-6">
        <p className="text-sm text-muted-foreground">{t.detail.notFound}</p>
        <Link to="/apps" className="mt-2 inline-block text-sm text-primary hover:underline">
          {t.detail.back}
        </Link>
      </div>
    );
  }

  return (
    <div className="flex h-full flex-col overflow-hidden">
      <AppHeader app={app} />

      <div className="flex-1 space-y-8 overflow-y-auto p-6">
        <FeedbackMessage message={message} error={error} />
        <DeploySection />
        <MetadataSection app={app} setMessage={setMessage} setError={setError} />
        <ListingSection app={app} />
        <VersionsSection versions={versions} loading={versionsLoading} />
        <OauthSection appId={app.id} oauthClient={oauthClient} setError={setError} />
        <SubmitReviewSection
          app={app}
          canPublish={canPublish}
          setMessage={setMessage}
          setError={setError}
        />
        <DeleteSection app={app} setError={setError} />
      </div>
    </div>
  );
}
