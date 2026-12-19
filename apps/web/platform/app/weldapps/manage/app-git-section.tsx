import { useId, useState, type ReactNode } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { toast } from 'sonner';
import { Loader2 } from 'lucide-react';
import { Button } from '@weldsuite/ui/components/button';
import { Input } from '@weldsuite/ui/components/input';
import { CopyButton } from '@weldsuite/ui/components/copy-button';
import { ConfirmDialog } from '@weldsuite/ui/components/confirm-dialog';
import {
  Form,
  FormControl,
  FormDescription,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from '@weldsuite/ui/components/form';
import {
  DEFAULT_GIT_BRANCH,
  DEFAULT_GIT_WORKFLOW,
  isGitBranch,
  isGitRepository,
  isGitWorkflow,
  normalizeGitRepository,
} from '@weldsuite/app-api-client/schemas/user-apps';
import { useI18n } from '@/lib/i18n/provider';
import { getIntlLocale } from '@/lib/i18n/date-locale';
import { getLocale } from '@weldsuite/i18n';
import {
  useConnectUserAppGit,
  useDisconnectUserAppGit,
  type UserApp,
} from '@/hooks/queries/use-user-apps-queries';
import { deployWorkflowYaml, externalApiOrigin } from './git-workflow';

/** Identifiers, not prose: no autocomplete, capitals or corrections. */
const IDENTIFIER_INPUT = {
  autoComplete: 'off',
  autoCapitalize: 'none',
  autoCorrect: 'off',
  spellCheck: false,
} as const;

function GitConnectForm({
  app,
  onDone,
}: Readonly<{ app: UserApp; onDone?: () => void }>) {
  const { t } = useI18n();
  const g = t.weldapps.git;
  const connect = useConnectUserAppGit();

  const schema = z.object({
    repository: z
      .string()
      .transform(normalizeGitRepository)
      .pipe(z.string().max(200, g.repositoryInvalid).refine(isGitRepository, g.repositoryInvalid)),
    branch: z.string().trim().max(255, g.branchInvalid).refine(isGitBranch, g.branchInvalid),
    workflow: z.string().trim().max(255, g.workflowInvalid).refine(isGitWorkflow, g.workflowInvalid),
  });
  type FormValues = z.infer<typeof schema>;

  const form = useForm<FormValues>({
    resolver: zodResolver(schema),
    defaultValues: {
      repository: app.gitRepository ?? '',
      branch: app.gitBranch ?? DEFAULT_GIT_BRANCH,
      workflow: app.gitWorkflow ?? DEFAULT_GIT_WORKFLOW,
    },
  });

  const onSubmit = async (values: FormValues) => {
    try {
      await connect.mutateAsync({ id: app.id, data: values });
      toast.success(g.connectSuccess);
      onDone?.();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : g.connectError);
    }
  };

  return (
    <Form {...form}>
      <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-3" noValidate>
        <FormField
          control={form.control}
          name="repository"
          render={({ field }) => (
            <FormItem>
              <FormLabel>{g.repositoryLabel}</FormLabel>
              <FormDescription>{g.repositoryHint}</FormDescription>
              <FormControl>
                <Input placeholder="owner/name" required {...IDENTIFIER_INPUT} {...field} />
              </FormControl>
              <FormMessage />
            </FormItem>
          )}
        />
        <div className="grid gap-3 sm:grid-cols-2">
          <FormField
            control={form.control}
            name="branch"
            render={({ field }) => (
              <FormItem>
                <FormLabel>{g.branchLabel}</FormLabel>
                <FormDescription>{g.branchHint}</FormDescription>
                <FormControl>
                  <Input required {...IDENTIFIER_INPUT} {...field} />
                </FormControl>
                <FormMessage />
              </FormItem>
            )}
          />
          <FormField
            control={form.control}
            name="workflow"
            render={({ field }) => (
              <FormItem>
                <FormLabel>{g.workflowLabel}</FormLabel>
                <FormDescription>{g.workflowHint}</FormDescription>
                <FormControl>
                  <Input required {...IDENTIFIER_INPUT} {...field} />
                </FormControl>
                <FormMessage />
              </FormItem>
            )}
          />
        </div>
        <div className="flex items-center gap-2">
          <Button type="submit" size="sm" disabled={form.formState.isSubmitting}>
            {form.formState.isSubmitting && <Loader2 className="h-4 w-4 mr-2 animate-spin" />}
            {app.gitRepository ? g.save : g.connect}
          </Button>
          {onDone && (
            <Button type="button" size="sm" variant="outline" onClick={onDone} disabled={form.formState.isSubmitting}>
              {g.cancel}
            </Button>
          )}
        </div>
      </form>
    </Form>
  );
}

function GitConnection({
  app,
  canDevelop,
  onChange,
}: Readonly<{ app: UserApp; canDevelop: boolean; onChange: () => void }>) {
  const { t, format } = useI18n();
  const g = t.weldapps.git;
  const disconnect = useDisconnectUserAppGit();
  const [disconnectOpen, setDisconnectOpen] = useState(false);
  const snippetId = useId();
  const repository = app.gitRepository ?? '';
  const branch = app.gitBranch ?? DEFAULT_GIT_BRANCH;
  const workflow = app.gitWorkflow ?? DEFAULT_GIT_WORKFLOW;
  const yaml = deployWorkflowYaml({ branch, apiUrl: externalApiOrigin() });

  const handleDisconnect = async () => {
    try {
      await disconnect.mutateAsync(app.id);
      toast.success(g.disconnectSuccess);
      setDisconnectOpen(false);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : g.disconnectError);
    }
  };

  return (
    <div className="space-y-3">
      <dl className="grid grid-cols-[max-content_1fr] gap-x-4 gap-y-1 text-sm">
        <dt className="text-muted-foreground">{g.repositoryLabel}</dt>
        <dd className="min-w-0 truncate">
          <a
            href={`https://github.com/${repository}`}
            target="_blank"
            rel="noreferrer"
            className="font-mono underline-offset-2 hover:underline"
          >
            {repository}
          </a>
        </dd>
        <dt className="text-muted-foreground">{g.branchLabel}</dt>
        <dd className="min-w-0 truncate font-mono">{branch}</dd>
        <dt className="text-muted-foreground">{g.workflowLabel}</dt>
        <dd className="min-w-0 truncate font-mono">{workflow}</dd>
      </dl>
      {app.gitConnectedAt && (
        <p className="text-xs text-muted-foreground">
          {format(g.connectedOn, {
            date: new Date(app.gitConnectedAt).toLocaleDateString(getIntlLocale(getLocale())),
          })}
        </p>
      )}

      <div>
        <div className="flex items-center justify-between gap-2 mb-1">
          <p id={`${snippetId}-label`} className="text-xs text-muted-foreground">
            {format(g.workflowInstructions, { path: `.github/workflows/${workflow}` })}
          </p>
          <CopyButton
            value={yaml}
            label={g.copyWorkflow}
            copiedLabel={g.copied}
            failedLabel={g.copyFailed}
          />
        </div>
        {/* Wraps rather than scrolls: no scroll area to reach by keyboard, and the copy keeps the lines. */}
        <pre
          aria-labelledby={`${snippetId}-label`}
          className="whitespace-pre-wrap break-words rounded-md border border-border bg-muted/40 p-3 text-xs leading-relaxed"
        >
          <code>{yaml}</code>
        </pre>
      </div>

      {canDevelop && (
        <div className="flex items-center gap-2">
          <Button type="button" size="sm" variant="outline" onClick={onChange}>
            {g.change}
          </Button>
          <Button
            type="button"
            size="sm"
            variant="outline"
            className="text-destructive hover:text-destructive"
            onClick={() => setDisconnectOpen(true)}
          >
            {g.disconnect}
          </Button>
        </div>
      )}

      <ConfirmDialog
        open={disconnectOpen}
        onOpenChange={setDisconnectOpen}
        title={format(g.disconnectTitle, { repository })}
        description={g.disconnectDescription}
        confirmLabel={g.disconnect}
        variant="destructive"
        onConfirm={handleDisconnect}
      />
    </div>
  );
}

/**
 * Deploy from GitHub: connect a repository so that each push to its branch
 * builds the app in GitHub Actions and deploys it with the run's OIDC token.
 */
export function AppGitSection({ app, canDevelop }: Readonly<{ app: UserApp; canDevelop: boolean }>) {
  const { t } = useI18n();
  const g = t.weldapps.git;
  const headingId = useId();
  const [editing, setEditing] = useState(false);

  let body: ReactNode;
  if (app.gitRepository && !editing) {
    body = <GitConnection app={app} canDevelop={canDevelop} onChange={() => setEditing(true)} />;
  } else if (canDevelop) {
    body = <GitConnectForm app={app} onDone={app.gitRepository ? () => setEditing(false) : undefined} />;
  } else {
    body = <p className="text-xs text-muted-foreground">{g.notConnected}</p>;
  }

  return (
    <section aria-labelledby={headingId}>
      <h3 id={headingId} className="text-sm font-semibold text-foreground mb-1">
        {g.title}
      </h3>
      <p className="text-xs text-muted-foreground mb-3">{g.description}</p>
      {body}
    </section>
  );
}
