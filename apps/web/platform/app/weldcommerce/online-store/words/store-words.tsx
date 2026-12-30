/**
 * The online store in words: say what you want and see the numbered changes in
 * the preview at once, keep or take out each one, and put it live when ready.
 * They go into the draft, which only the shop's own people see; taking one out
 * makes the draft again from how it was before. The preview is the editor's
 * own. Changing by hand stays one press away.
 */
import { useState, type ComponentProps } from 'react';
import { useCan } from '@weldsuite/permissions/react';
import { Button } from '@weldsuite/ui/components/button';
import { EmptyState } from '@weldsuite/ui/components/empty-state';
import { ErrorState } from '@weldsuite/ui/components/error-banner';
import { SegmentedControl } from '@weldsuite/ui/components/segmented-control';
import type { StoreIdea } from '@weldsuite/app-api-client/schemas/commerce-assistant';
import type { SiteDocument } from '@weldsuite/storefront-theme/catalog';
import { AssistantComposer } from '@/components/app-assistant/composer';
import { isCommerceAiAvailable, useStoreIdea } from '@/hooks/queries/use-commerce-assistant-queries';
import { revisionConflict, useOnlineStoreSite, useSaveDraft, type OnlineStoreSiteDetail } from '@/hooks/queries/use-online-store-queries';
import { getLocale } from '@/lib/i18n';
import { useI18n } from '@/lib/i18n/provider';
import { Link } from '@/lib/router';
import { cn } from '@/lib/utils';
import { CommerceStoreCardsSkeleton } from '@/app/weldcommerce/skeletons';
import { errorMessage } from '../../lib/text';
import { PublishDialog } from '../components/publish-dialog';
import { usePreviewBridge } from '../editor/use-preview-bridge';
import { applyPatches } from './apply-patches';

type Device = 'desktop' | 'mobile';
/** What was proposed, and the draft it was made for. */
interface Proposal {
  idea: StoreIdea;
  before: SiteDocument;
}

function Preview({ site, device, frame }: Readonly<{ site: OnlineStoreSiteDetail; device: Device; frame: ReturnType<typeof usePreviewBridge> }>) {
  const { t } = useI18n();
  const copy = t.weldcommerceAssistant.store;
  if (!site.previewHost) return <p className="m-auto max-w-sm p-6 text-center text-sm text-muted-foreground">{copy.noPreview}</p>;
  if (frame.url) {
    return (
      <iframe
        ref={frame.frameRef}
        src={frame.url}
        title={copy.preview}
        sandbox="allow-scripts allow-same-origin allow-forms allow-popups"
        className={cn('mx-auto h-full rounded-xl border bg-background', device === 'mobile' ? 'w-[390px] max-w-full' : 'w-full')}
      />
    );
  }
  if (frame.state === 'error') return <ErrorState message={t.weldcommerceAssistant.common.loadFailed} onRetry={() => void frame.reload()} />;
  return (
    <p role="status" className="m-auto animate-pulse text-sm text-muted-foreground">
      {copy.preview}
    </p>
  );
}

type Change = StoreIdea['changes'][number];

/** The numbered changes, each with keeping it or taking it out. */
function ChangeList({
  changes,
  out,
  busy,
  onMark,
  onToggle,
}: Readonly<{
  changes: readonly Change[];
  /** The numbers of the changes that are taken out. */
  out: ReadonlySet<number>;
  busy: boolean;
  onMark: (sectionId: string | null) => void;
  onToggle: (change: Change, remove: boolean) => void;
}>) {
  const { t } = useI18n();
  const copy = t.weldcommerceAssistant.store;
  return (
    <ol aria-label={copy.changes} className="space-y-2">
      {changes.map((change) => {
        const taken = out.has(change.number);
        return (
          <li
            key={change.number}
            onPointerEnter={() => onMark(change.sectionId)}
            onFocus={() => onMark(change.sectionId)}
            className={cn('rounded-2xl border bg-card p-3', taken && 'opacity-60')}
          >
            <p className="text-sm font-medium">
              <span className="mr-2 inline-flex size-5 items-center justify-center rounded-full bg-agent-soft text-xs tabular-nums text-agent-ink">{change.number}</span>
              {change.title}
            </p>
            <p className="mt-1 text-[13px] text-muted-foreground">{change.detail}</p>
            {change.sectionId === null ? <p className="text-xs text-muted-foreground">{copy.theme}</p> : null}
            <div className="mt-2 flex gap-2">
              {[false, true].map((remove) => (
                <Button
                  key={String(remove)}
                  type="button"
                  size="sm"
                  variant={taken === remove ? 'secondary' : 'ghost'}
                  aria-pressed={taken === remove}
                  disabled={busy}
                  onClick={() => onToggle(change, remove)}
                >
                  {remove ? copy.takeOut : copy.keep}
                </Button>
              ))}
            </div>
          </li>
        );
      })}
    </ol>
  );
}

/** The answer to what they said: the changes, and whether they are in the draft. */
function Proposed({
  idea,
  thinking,
  saving,
  problem,
  out,
  onMark,
  onToggle,
}: Readonly<
  Pick<ComponentProps<typeof ChangeList>, 'out' | 'onMark' | 'onToggle'> & {
    idea: StoreIdea | null;
    thinking: boolean;
    saving: boolean;
    problem: string | null;
  }
>) {
  const { t } = useI18n();
  const copy = t.weldcommerceAssistant.store;
  return (
    <>
      <p className="text-sm text-muted-foreground" role="status">
        {thinking ? copy.thinking : (idea?.reply ?? copy.sayFirst)}
      </p>
      {idea && idea.changes.length === 0 ? <p className="text-sm">{copy.noChanges}</p> : null}
      {idea && idea.changes.length > 0 ? (
        <ChangeList changes={idea.changes} out={out} busy={saving} onMark={onMark} onToggle={onToggle} />
      ) : null}
      {problem ? (
        <p role="alert" className="text-sm text-destructive">
          {problem}
        </p>
      ) : null}
      {idea && idea.changes.length > 0 && !problem ? (
        <p role="status" className="text-xs text-muted-foreground">
          {saving ? copy.saving : copy.saved}
        </p>
      ) : null}
    </>
  );
}

function Studio({ site }: Readonly<{ site: OnlineStoreSiteDetail }>) {
  const { t } = useI18n();
  const copy = t.weldcommerceAssistant.store;
  const canUpdate = useCan('websites:update');
  const canPublish = useCan('websites:manage');
  const say = useStoreIdea();
  const save = useSaveDraft();
  const [proposal, setProposal] = useState<Proposal | null>(null);
  const [out, setOut] = useState<ReadonlySet<number>>(new Set());
  const [device, setDevice] = useState<Device>('desktop');
  const [publishing, setPublishing] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const frame = usePreviewBridge({ siteId: site.id, enabled: !!site.previewHost, onMessage: () => undefined });
  const ai = isCommerceAiAvailable();
  const idea = proposal?.idea ?? null;

  const mark = (sectionId: string | null) => {
    if (sectionId) frame.send({ type: 'highlight', sectionId });
  };

  /** The draft as it was, with the changes that are not taken out. */
  const show = ({ idea: made, before }: Proposal, taken: ReadonlySet<number>, revision: number, sectionId: string | null) => {
    setProblem(null);
    let document;
    try {
      document = applyPatches(before, made.changes.filter((change) => !taken.has(change.number)).flatMap((change) => change.patches));
    } catch {
      return setProblem(copy.failed);
    }
    save.mutate(
      { siteId: site.id, document, revision },
      {
        onSuccess: () => {
          setOut(taken);
          frame.send({ type: 'refresh' });
          mark(sectionId);
        },
        onError: (error) => setProblem(revisionConflict(error) === null ? errorMessage(error, copy.failed) : copy.conflict),
      },
    );
  };

  const ask = (text: string) => {
    setProblem(null);
    say.mutate(
      { siteId: site.id, input: { text, template: 'home', locale: getLocale() } },
      {
        onSuccess: (result) => {
          // The changes were made for this revision; on any other they may hit the wrong section.
          if (result.revision !== site.draftRevision) return setProblem(copy.conflict);
          const next = { idea: result, before: site.draft };
          setProposal(next);
          setOut(new Set());
          if (result.changes.length > 0) show(next, new Set(), result.revision, result.changes[0].sectionId);
        },
        onError: (error) => setProblem(errorMessage(error, copy.failed)),
      },
    );
  };

  const toggle = (change: Change, remove: boolean) => {
    if (!proposal || save.isPending || out.has(change.number) === remove) return;
    const next = new Set(out);
    if (remove) next.add(change.number);
    else next.delete(change.number);
    show(proposal, next, site.draftRevision, change.sectionId);
  };

  return (
    <div className="flex h-full min-h-0 flex-col">
      <header className="flex min-h-[57px] shrink-0 flex-wrap items-center justify-between gap-2 border-b px-4 py-2">
        <div className="min-w-0">
          <h1 className="truncate text-sm font-medium">{site.channelName}</h1>
          <p className="truncate text-xs text-muted-foreground">{site.hasUnpublishedChanges ? copy.unpublished : copy.upToDate}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <SegmentedControl<Device>
            ariaLabel={copy.device}
            value={device}
            onChange={setDevice}
            options={[
              { value: 'desktop', label: copy.desktop },
              { value: 'mobile', label: copy.mobile },
            ]}
          />
          <Button asChild size="sm" variant="ghost">
            <Link href="/weldcommerce/online-store?all=1">{copy.pagesAndMenus}</Link>
          </Button>
          <Button asChild size="sm" variant="outline">
            <Link href={`/weldcommerce/online-store/${site.id}/editor`}>{copy.editByHand}</Link>
          </Button>
          {canPublish ? (
            <Button size="sm" onClick={() => setPublishing(true)}>
              {copy.putLive}
            </Button>
          ) : null}
        </div>
      </header>
      <div className="grid min-h-0 flex-1 overflow-y-auto lg:grid-cols-[22rem_minmax(0,1fr)] lg:overflow-hidden">
        <aside className="flex flex-col gap-3 border-b p-4 lg:min-h-0 lg:overflow-y-auto lg:border-b-0 lg:border-r">
          {!ai || !canUpdate ? (
            <EmptyState title={canUpdate ? copy.noAiTitle : t.weldcommerceAssistant.common.noAccess} />
          ) : (
            <>
              <Proposed idea={idea} thinking={say.isPending} saving={save.isPending} problem={problem} out={out} onMark={mark} onToggle={toggle} />
              <div className="mt-auto">
                <AssistantComposer placeholder={copy.say} isSending={say.isPending} onSubmit={ask} />
              </div>
            </>
          )}
        </aside>
        <div className="flex min-h-[60vh] flex-col bg-muted/30 p-3 lg:min-h-0">
          <Preview site={site} device={device} frame={frame} />
        </div>
      </div>
      {publishing ? <PublishDialog open onOpenChange={setPublishing} siteId={site.id} /> : null}
    </div>
  );
}

export function StoreWords({ siteId }: Readonly<{ siteId: string }>) {
  const { t } = useI18n();
  const query = useOnlineStoreSite(siteId);
  if (query.isError && !query.data) {
    return (
      <div className="p-6">
        <ErrorState message={t.weldcommerceAssistant.common.loadFailed} onRetry={() => void query.refetch()} />
      </div>
    );
  }
  if (!query.data) return <CommerceStoreCardsSkeleton />;
  return <Studio key={siteId} site={query.data.data} />;
}
