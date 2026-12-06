import { useRef, useState, type ReactNode } from 'react';
import { FileText, LayoutTemplate, Sparkles } from 'lucide-react';
import { useTranslations } from '@weldsuite/i18n/client';
import type { BoundDocument } from '@weldsuite/app-api-client/schemas/bound';
import { Button } from '@weldsuite/ui/components/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@weldsuite/ui/components/dialog';
import { ErrorState } from '@weldsuite/ui/components/error-banner';
import { Input } from '@weldsuite/ui/components/input';
import { Label } from '@weldsuite/ui/components/label';
import { Skeleton } from '@weldsuite/ui/components/skeleton';
import { useBoundStarterTemplates, useBoundTemplates } from '@/hooks/queries/use-bound-queries';
import { BlockEditor } from '../../editor/block-editor';
import { emptyDocument, mergeTagText, type MergeTag } from '../../editor/document-ops';
import { MergeTagPicker } from '../../editor/merge-tag-picker';
import type { CampaignForm } from './form';

const SUBJECT_EXCLUDED_TAGS: readonly MergeTag[] = ['campaign.subject', 'links.unsubscribe', 'links.preferences', 'links.web_view'];

interface StepProps {
  form: CampaignForm;
  onChange: (patch: Partial<CampaignForm>) => void;
  /** Subject, preheader and content may be edited (a draft; not a paused campaign). */
  editable: boolean;
}

/** Puts `text` into an input at its caret (replacing the selection) and returns the new value. */
function insertAtCaret(input: HTMLInputElement | null, current: string, text: string): { value: string; caret: number } {
  const start = input?.selectionStart ?? current.length;
  const end = input?.selectionEnd ?? current.length;
  return { value: current.slice(0, start) + text + current.slice(end), caret: start + text.length };
}

function MergeTagInput({
  id,
  label,
  value,
  onChange,
  disabled,
  maxLength,
  hint,
}: Readonly<{ id: string; label: string; value: string; onChange: (value: string) => void; disabled: boolean; maxLength: number; hint?: string }>) {
  const ref = useRef<HTMLInputElement>(null);
  const insert = (tag: MergeTag) => {
    const { value: next, caret } = insertAtCaret(ref.current, value, mergeTagText(tag));
    onChange(next.slice(0, maxLength));
    requestAnimationFrame(() => {
      ref.current?.focus();
      ref.current?.setSelectionRange(caret, caret);
    });
  };
  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between gap-2">
        <Label htmlFor={id}>{label}</Label>
        <MergeTagPicker size="xs" exclude={SUBJECT_EXCLUDED_TAGS} disabled={disabled} onPick={insert} />
      </div>
      <Input id={id} ref={ref} value={value} maxLength={maxLength} disabled={disabled} onChange={(event) => onChange(event.target.value)} />
      {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
    </div>
  );
}

interface Start {
  document: BoundDocument;
  templateId: string | null;
}

interface StartOption {
  key: string;
  name: string;
  description: string | null;
  start: Start;
}

/** One group of starting points: a heading and a card per option. */
function StartGroup({ title, icon, options, onPick }: Readonly<{ title: string; icon: ReactNode; options: StartOption[]; onPick: (start: Start) => void }>) {
  return (
    <section className="space-y-2">
      <h3 className="text-sm font-medium">{title}</h3>
      <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {options.map((option) => (
          <li key={option.key}>
            <button type="button" onClick={() => onPick(option.start)} className="flex h-full w-full items-start gap-3 rounded-lg border bg-card p-3 text-left transition-colors hover:bg-accent/40 focus-visible:ring-2 focus-visible:ring-ring">
              <span className="mt-0.5 text-muted-foreground" aria-hidden>{icon}</span>
              <span className="min-w-0">
                <span className="block truncate text-sm font-medium">{option.name}</span>
                {option.description && <span className="line-clamp-2 text-xs text-muted-foreground">{option.description}</span>}
              </span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** A group whose options load: a skeleton meanwhile, the error with a retry, nothing when there are none. */
function LoadedStartGroup({
  query,
  failed,
  options,
  ...group
}: Readonly<{
  query: { isLoading: boolean; isError: boolean; refetch: () => unknown };
  failed: string;
  options: StartOption[] | undefined;
  title: string;
  icon: ReactNode;
  onPick: (start: Start) => void;
}>) {
  if (query.isLoading) return <Skeleton className="h-16 w-full" />;
  if (query.isError) return <ErrorState message={failed} onRetry={() => void query.refetch()} />;
  if (!options?.length) return null;
  return <StartGroup {...group} options={options} />;
}

/** Where the content starts: blank, a starter shipped with WeldBound or one of the workspace's templates. */
function StartPicker({ onPick }: Readonly<{ onPick: (start: Start) => void }>) {
  const t = useTranslations();
  const starters = useBoundStarterTemplates();
  const templates = useBoundTemplates();

  const blank: StartOption = {
    key: 'blank',
    name: t('weldbound.campaigns.content.blank'),
    description: t('weldbound.campaigns.content.blankDescription'),
    start: { document: emptyDocument(), templateId: null },
  };

  return (
    <div className="space-y-6">
      <p className="text-sm text-muted-foreground">{t('weldbound.campaigns.content.startHint')}</p>
      <StartGroup title={t('weldbound.campaigns.content.blankGroup')} icon={<FileText className="size-5" />} options={[blank]} onPick={onPick} />
      <LoadedStartGroup
        query={starters}
        failed={t('weldbound.campaigns.content.startersFailed')}
        title={t('weldbound.campaigns.content.startersGroup')}
        icon={<Sparkles className="size-5" />}
        options={starters.data?.map((starter) => ({ key: starter.key, name: starter.name, description: starter.description, start: { document: starter.document, templateId: null } }))}
        onPick={onPick}
      />
      <LoadedStartGroup
        query={templates}
        failed={t('weldbound.campaigns.content.templatesFailed')}
        title={t('weldbound.campaigns.content.templatesGroup')}
        icon={<LayoutTemplate className="size-5" />}
        options={templates.data?.map((template) => ({ key: template.id, name: template.name, description: template.description, start: { document: template.document, templateId: template.id } }))}
        onPick={onPick}
      />
    </div>
  );
}

/** A campaign without content yet: where it can start, or a note when it can't be edited. */
function NoContent({ editable, onPick }: Readonly<{ editable: boolean; onPick: (start: Start) => void }>) {
  const t = useTranslations();
  if (editable) return <StartPicker onPick={onPick} />;
  return <p className="text-sm text-muted-foreground">{t('weldbound.campaigns.content.noContent')}</p>;
}

/** Subject, preheader and the content: start from a template, a starter or blank, then edit the campaign's own copy with the block editor. */
export function ContentStep({ form, onChange, editable }: Readonly<StepProps>) {
  const t = useTranslations();
  const [changing, setChanging] = useState(false);

  const pick = (start: Start) => {
    onChange({ document: start.document, templateId: start.templateId });
    setChanging(false);
  };

  return (
    <div className="space-y-6">
      <div className="grid max-w-4xl gap-4 md:grid-cols-2">
        <MergeTagInput id="weldbound-campaign-subject" label={t('weldbound.campaigns.content.subject')} value={form.subject} maxLength={998} disabled={!editable} onChange={(subject) => onChange({ subject })} />
        <MergeTagInput id="weldbound-campaign-preheader" label={t('weldbound.campaigns.content.preheader')} value={form.preheader} maxLength={500} disabled={!editable} hint={t('weldbound.campaigns.content.preheaderHint')} onChange={(preheader) => onChange({ preheader })} />
      </div>

      {form.document === null ? (
        <NoContent editable={editable} onPick={pick} />
      ) : (
        <div className="space-y-3">
          {editable && (
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-sm text-muted-foreground">
                {form.templateId ? t('weldbound.campaigns.content.copyOfTemplate') : t('weldbound.campaigns.content.ownContent')}
              </p>
              <Button type="button" variant="outline" size="sm" onClick={() => setChanging(true)}>
                {t('weldbound.campaigns.content.changeStart')}
              </Button>
            </div>
          )}
          <BlockEditor
            document={form.document}
            onChange={(document) => onChange({ document })}
            readOnly={!editable}
            subject={form.subject}
            preheader={form.preheader}
            className="min-h-[40rem] lg:h-[calc(100vh-18rem)]"
          />
        </div>
      )}

      <Dialog open={changing} onOpenChange={setChanging}>
        <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-3xl">
          <DialogHeader>
            <DialogTitle>{t('weldbound.campaigns.content.changeStartTitle')}</DialogTitle>
            <DialogDescription>{t('weldbound.campaigns.content.changeStartDescription')}</DialogDescription>
          </DialogHeader>
          <StartPicker onPick={pick} />
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setChanging(false)}>
              {t('common.actions.cancel')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
