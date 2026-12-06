import { useRef, useState } from 'react';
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

/** Where the content starts: blank, a starter shipped with WeldBound or one of the workspace's templates. */
function StartPicker({ onPick }: Readonly<{ onPick: (start: Start) => void }>) {
  const t = useTranslations();
  const starters = useBoundStarterTemplates();
  const templates = useBoundTemplates();

  const group = (title: string, children: React.ReactNode) => (
    <section className="space-y-2">
      <h3 className="text-sm font-medium">{title}</h3>
      <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">{children}</ul>
    </section>
  );
  const card = (key: string, icon: React.ReactNode, name: string, description: string | null, start: Start) => (
    <li key={key}>
      <button type="button" onClick={() => onPick(start)} className="flex h-full w-full items-start gap-3 rounded-lg border bg-card p-3 text-left transition-colors hover:bg-accent/40 focus-visible:ring-2 focus-visible:ring-ring">
        <span className="mt-0.5 text-muted-foreground" aria-hidden>{icon}</span>
        <span className="min-w-0">
          <span className="block truncate text-sm font-medium">{name}</span>
          {description && <span className="line-clamp-2 text-xs text-muted-foreground">{description}</span>}
        </span>
      </button>
    </li>
  );

  return (
    <div className="space-y-6">
      <p className="text-sm text-muted-foreground">{t('weldbound.campaigns.content.startHint')}</p>
      {group(
        t('weldbound.campaigns.content.blankGroup'),
        card('blank', <FileText className="size-5" />, t('weldbound.campaigns.content.blank'), t('weldbound.campaigns.content.blankDescription'), { document: emptyDocument(), templateId: null }),
      )}
      {starters.isLoading ? (
        <Skeleton className="h-16 w-full" />
      ) : starters.isError ? (
        <ErrorState message={t('weldbound.campaigns.content.startersFailed')} onRetry={() => void starters.refetch()} />
      ) : (
        (starters.data?.length ?? 0) > 0 &&
        group(
          t('weldbound.campaigns.content.startersGroup'),
          starters.data?.map((starter) => card(starter.key, <Sparkles className="size-5" />, starter.name, starter.description, { document: starter.document, templateId: null })),
        )
      )}
      {templates.isLoading ? (
        <Skeleton className="h-16 w-full" />
      ) : templates.isError ? (
        <ErrorState message={t('weldbound.campaigns.content.templatesFailed')} onRetry={() => void templates.refetch()} />
      ) : (
        (templates.data?.length ?? 0) > 0 &&
        group(
          t('weldbound.campaigns.content.templatesGroup'),
          templates.data?.map((template) => card(template.id, <LayoutTemplate className="size-5" />, template.name, template.description, { document: template.document, templateId: template.id })),
        )
      )}
    </div>
  );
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
        editable ? (
          <StartPicker onPick={pick} />
        ) : (
          <p className="text-sm text-muted-foreground">{t('weldbound.campaigns.content.noContent')}</p>
        )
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
